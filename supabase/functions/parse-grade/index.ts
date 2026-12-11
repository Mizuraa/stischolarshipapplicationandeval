import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

// Weakest Gemini model that still handles images + JSON schema reliably.
// Do not silently upgrade this to a larger model.
const MODEL = "gemini-3.1-flash-lite";
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/pdf",
]);

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    subjects: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          name: { type: "STRING" },
          grade: { type: "NUMBER" },
          units: { type: "NUMBER" },
        },
        required: ["name", "grade"],
      },
    },
    term: { type: "STRING" },
    confidence: { type: "NUMBER" },
  },
  required: ["subjects"],
};

const PROMPT = [
  "Extract all course/subject names and numeric grades from this grade report.",
  "Return only JSON matching the provided schema.",
  "Keep the exact numeric grade shown on the report (whether on a 1.00-5.00 scale or 0-100 scale).",
  "Include units only when visible.",
  "Do not guess or invent subjects.",
  'If this is not a readable grade report, return {"subjects": []}.',
].join(" ");

type ParsedSubject = {
  name: string;
  grade: number;
  units?: number;
};

type ParsedReport = {
  subjects: ParsedSubject[];
  term?: string;
  confidence?: number;
};

type ScreeningResult = {
  scale: "five_point" | "hundred_point";
  passed: boolean;
  status: "Pending Checker" | "Declined";
  flaggedSubjects: Array<{ name: string; grade: number }>;
  reason: string;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

function sanitizeStudentNumber(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9_-]/g, "_");
}

function extractStoragePath(url: string): string {
  try {
    const pathname = new URL(url).pathname;
    for (const marker of [
      "/storage/v1/object/public/scholarship-docs/",
      "/storage/v1/object/sign/scholarship-docs/",
    ]) {
      if (pathname.startsWith(marker)) {
        return decodeURIComponent(pathname.slice(marker.length));
      }
    }
  } catch {
    // Ignore malformed URLs and fall through.
  }
  return "";
}

function normalizeMime(type: string, path: string): string {
  if (ALLOWED_MIME.has(type)) return type;

  const extension = path.split(".").pop()?.toLowerCase() ?? "";
  const byExtension: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    pdf: "application/pdf",
  };
  return byExtension[extension] ?? type;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

function validateParsed(value: unknown): ParsedReport {
  if (!value || typeof value !== "object") {
    throw new Error("Gemini returned an invalid extraction.");
  }

  const record = value as Record<string, unknown>;
  const rawSubjects = Array.isArray(record.subjects) ? record.subjects : [];
  const subjects: ParsedSubject[] = [];

  for (const item of rawSubjects) {
    if (!item || typeof item !== "object") continue;
    const subject = item as Record<string, unknown>;
    if (typeof subject.name !== "string" || subject.name.trim() === "") {
      continue;
    }

    const grade =
      typeof subject.grade === "number" ? subject.grade : Number(subject.grade);

    if (!Number.isFinite(grade) || grade < 0 || grade > 100) continue;

    const parsed: ParsedSubject = {
      name: subject.name.trim(),
      grade,
    };

    if (typeof subject.units === "number" && Number.isFinite(subject.units)) {
      parsed.units = subject.units;
    }

    subjects.push(parsed);
  }

  if (subjects.length === 0) {
    throw new Error("No readable grades found in the uploaded image.");
  }

  return {
    subjects,
    ...(typeof record.term === "string" && record.term.trim() !== ""
      ? { term: record.term.trim() }
      : {}),
    ...(typeof record.confidence === "number" &&
    Number.isFinite(record.confidence)
      ? { confidence: record.confidence }
      : {}),
  };
}

function evaluateGrades(subjects: ParsedSubject[]): ScreeningResult {
  const maxGrade = Math.max(...subjects.map((s) => s.grade));
  const isFivePointScale = maxGrade <= 5.0;

  if (isFivePointScale) {
    const flagged = subjects
      .filter((s) => s.grade >= 2.5)
      .map((s) => ({ name: s.name, grade: s.grade }));

    if (flagged.length > 0) {
      return {
        scale: "five_point",
        passed: false,
        status: "Declined",
        flaggedSubjects: flagged,
        reason: `RULE-03 failed (1.00-5.00 scale): grade >= 2.50 in ${flagged
          .map((f) => `${f.name} (${f.grade})`)
          .join(", ")}.`,
      };
    }

    return {
      scale: "five_point",
      passed: true,
      status: "Pending Checker",
      flaggedSubjects: [],
      reason:
        "Passed RULE-03 grade check (all subjects < 2.50); queued for Checker.",
    };
  }

  // 0-100 scale fallback (passing grade >= 75)
  const flagged = subjects
    .filter((s) => s.grade < 75)
    .map((s) => ({ name: s.name, grade: s.grade }));

  if (flagged.length > 0) {
    return {
      scale: "hundred_point",
      passed: false,
      status: "Declined",
      flaggedSubjects: flagged,
      reason: `Grade below 75 on 0-100 scale in ${flagged
        .map((f) => `${f.name} (${f.grade})`)
        .join(", ")}.`,
    };
  }

  return {
    scale: "hundred_point",
    passed: true,
    status: "Pending Checker",
    flaggedSubjects: [],
    reason: "Passed grade check (all subjects >= 75); queued for Checker.",
  };
}

async function callGemini(
  apiKey: string,
  base64Image: string,
  mimeType: string,
): Promise<{ parsed: unknown; rawText: string }> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

  const payload = {
    contents: [
      {
        parts: [
          { text: PROMPT },
          { inline_data: { mime_type: mimeType, data: base64Image } },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 2048,
      responseMimeType: "application/json",
      responseSchema: RESPONSE_SCHEMA,
    },
  };

  let lastError = "";

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-goog-api-key": apiKey,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(45_000),
    });

    if (response.ok) {
      const data = await response.json();
      const blockReason = data?.promptFeedback?.blockReason;
      if (blockReason) {
        throw new Error(`Gemini blocked the image (${blockReason}).`);
      }

      const parts = data?.candidates?.[0]?.content?.parts ?? [];
      const rawText = parts
        .map((part: { text?: string }) => part.text ?? "")
        .join("")
        .trim();

      if (!rawText) {
        throw new Error("Gemini returned no text for this image.");
      }

      return { parsed: JSON.parse(rawText), rawText };
    }

    const errorBody = (await response.text()).slice(0, 300);

    if ([429, 500, 503].includes(response.status) && attempt < 2) {
      lastError = `Gemini ${response.status}: ${errorBody}`;
      await new Promise((resolve) =>
        setTimeout(resolve, 1_000 * (attempt + 1)),
      );
      continue;
    }

    throw new Error(`Gemini ${response.status}: ${errorBody}`);
  }

  throw new Error(lastError || "Gemini request failed.");
}

async function resolveGeminiKey(admin: SupabaseClient): Promise<string> {
  const fromEnvironment = Deno.env.get("GEMINI_API_KEY");
  if (fromEnvironment) return fromEnvironment;

  const { data, error } = await admin
    .from("app_settings")
    .select("value")
    .eq("key", "GEMINI_API_KEY")
    .maybeSingle();

  if (error) throw error;
  return data?.value ?? "";
}

async function saveReport(
  admin: SupabaseClient,
  values: {
    application_id: string;
    student_number: string;
    storage_path: string;
    status: "parsed" | "failed";
    parsed?: ParsedReport | null;
    raw_text?: string | null;
    error?: string | null;
  },
): Promise<void> {
  const { error } = await admin.from("grade_reports").upsert(
    {
      ...values,
      model: MODEL,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "application_id" },
  );

  if (error) {
    console.error("grade_reports upsert failed:", error.message);
  }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  if (request.method !== "POST") {
    return json({ ok: false, error: "Method not allowed." }, 405);
  }

  let studentNumber = "";
  let applicationId = "";
  let storagePath = "";
  let admin: SupabaseClient | null = null;

  try {
    const body = await request.json().catch(() => null);
    studentNumber =
      typeof body?.studentNumber === "string" ? body.studentNumber.trim() : "";

    if (!studentNumber || studentNumber.length > 64) {
      return json(
        { ok: false, error: "A valid studentNumber is required." },
        400,
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !serviceRoleKey) {
      console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
      return json({ ok: false, error: "Server is not configured." }, 500);
    }

    admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const client = admin;

    const geminiApiKey = await resolveGeminiKey(client);
    if (!geminiApiKey) {
      console.error(
        "Missing GEMINI_API_KEY in function secrets and app_settings.",
      );
      return json({ ok: false, error: "Server is not configured." }, 500);
    }

    const { data: application, error: applicationError } = await client
      .from("application")
      .select("id, form_data")
      .eq("student_number", studentNumber)
      .maybeSingle();

    if (applicationError) throw applicationError;
    if (!application) {
      return json({ ok: false, error: "Application not found." }, 404);
    }

    applicationId = application.id;

    const formData = (application.form_data ?? {}) as Record<string, unknown>;
    const nested = (formData.formData ?? {}) as Record<string, unknown>;
    const gradePath =
      typeof nested.gradePath === "string"
        ? nested.gradePath
        : typeof formData.gradePath === "string"
          ? formData.gradePath
          : "";
    const gradeUrl =
      typeof nested.gradeUrl === "string"
        ? nested.gradeUrl
        : typeof formData.gradeUrl === "string"
          ? formData.gradeUrl
          : "";
    storagePath = gradePath || extractStoragePath(gradeUrl);

    if (!storagePath) {
      return json({ ok: false, error: "No grade report was uploaded." }, 400);
    }

    const expectedPrefix = `${sanitizeStudentNumber(studentNumber)}/`;
    if (storagePath.includes("..") || !storagePath.startsWith(expectedPrefix)) {
      return json({ ok: false, error: "Invalid grade report path." }, 400);
    }

    const { data: file, error: downloadError } = await client.storage
      .from("scholarship-docs")
      .download(storagePath);

    if (downloadError || !file) {
      throw new Error(
        `Could not download the grade report: ${downloadError?.message ?? "unknown error"}`,
      );
    }

    if (file.size > MAX_FILE_BYTES) {
      throw new Error("The grade report is larger than the 5 MB limit.");
    }

    const mimeType = normalizeMime(file.type, storagePath);
    if (!ALLOWED_MIME.has(mimeType)) {
      throw new Error(
        "Unsupported file type. Upload a PNG, JPG, WEBP, or PDF.",
      );
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const base64Image = toBase64(bytes);
    const extraction = await callGemini(geminiApiKey, base64Image, mimeType);
    const parsed = validateParsed(extraction.parsed);
    const screening = evaluateGrades(parsed.subjects);

    await saveReport(client, {
      application_id: applicationId,
      student_number: studentNumber,
      storage_path: storagePath,
      status: "parsed",
      parsed,
      raw_text: extraction.rawText,
      error: null,
    });

    await client
      .from("application")
      .update({
        status: screening.status,
        rejection_reason: screening.passed ? null : screening.reason,
        updated_at: new Date().toISOString(),
      })
      .eq("id", applicationId);

    return json({
      ok: true,
      subjects: parsed.subjects,
      term: parsed.term ?? null,
      screening,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Grade extraction failed.";

    console.error("parse-grade failed:", message);

    if (admin && applicationId) {
      await saveReport(admin, {
        application_id: applicationId,
        student_number: studentNumber,
        storage_path: storagePath,
        status: "failed",
        parsed: null,
        raw_text: null,
        error: message,
      });

      await admin
        .from("application")
        .update({
          status: "Pending Checker",
          updated_at: new Date().toISOString(),
        })
        .eq("id", applicationId);
    }

    return json({ ok: false, error: message }, 502);
  }
});
