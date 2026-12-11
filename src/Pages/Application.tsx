import { useState, useCallback, useMemo, useEffect, useRef } from "react";
import {
  Link,
  useNavigate,
  useSearchParams,
  useLocation,
} from "react-router-dom";
import { supabase } from "../lib/supabase";

type ParsedSubject = {
  name: string;
  grade: number;
  units?: number;
};

type GradeParseState =
  | { status: "idle" }
  | { status: "processing" }
  | {
      status: "done";
      subjects: ParsedSubject[];
      term?: string;
      screeningResult?: "PASS" | "DECLINED" | "NEEDS_REVIEW";
      screeningReason?: string;
    }
  | { status: "failed"; message: string };

type ExtraDocRequirement = {
  key: string;
  label: string;
  required: boolean;
};

const ALLOWED_GRADE_MIME = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/pdf",
];

const AI_PARSE_TIMEOUT_MS = 95000;

function getRequiredExtraDocs(
  selectedProgram: string,
  applicantType: "new" | "old",
): ExtraDocRequirement[] {
  const docs: ExtraDocRequirement[] = [
    {
      key: "psa_birth_cert",
      label: "PSA Birth Certificate Photocopy",
      required: applicantType === "new",
    },
    {
      key: "entrance_result",
      label: "Entrance Examination / Student Application Invoice",
      required: applicantType === "new",
    },
  ];

  if (
    selectedProgram.includes("President's Honors List") ||
    selectedProgram.includes("Alumni") ||
    selectedProgram.includes("Sibling")
  ) {
    docs.push({
      key: "supporting_certificate",
      label:
        selectedProgram === "Sibling Scholarship"
          ? "Sibling Enrollment / Birth Certificate Proof"
          : selectedProgram === "Alumni Scholarship"
            ? "Alumni / Graduation Certificate"
            : "Honors / Good Moral Certificate",
      required: true,
    });
  }

  if (selectedProgram === "GSIS Educational Assistance") {
    docs.push({
      key: "gsis_id_copy",
      label: "GSIS UMID / Member ID Photocopy",
      required: true,
    });
  }

  if (selectedProgram === "Pag-IBIG Educational Assistance") {
    docs.push({
      key: "pagibig_card_copy",
      label: "Pag-IBIG Loyalty / Loyalty Plus Card Photocopy",
      required: true,
    });
  }

  return docs;
}

export default function Application() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const formRef = useRef<HTMLFormElement | null>(null);

  const initialMode: "new" | "old" =
    searchParams.get("mode") === "old" ||
    (location.state as { applicantType?: string } | null)?.applicantType ===
      "old"
      ? "old"
      : "new";

  const [applicantType, setApplicantType] = useState<"new" | "old">(
    initialMode,
  );

  useEffect(() => {
    const paramMode = searchParams.get("mode");
    const stateMode = (location.state as { applicantType?: string } | null)
      ?.applicantType;
    if (paramMode === "old" || stateMode === "old") {
      setApplicantType("old");
    } else if (paramMode === "new" || stateMode === "new") {
      setApplicantType("new");
    }
  }, [searchParams, location.state]);

  const [academicLevel, setAcademicLevel] = useState("Tertiary");
  const [selectedProgram, setSelectedProgram] = useState(
    "Tertiary Open Scholarship",
  );
  const [enrolledProgram, setEnrolledProgram] = useState("BSIT");
  const [term, setTerm] = useState("Term 1");
  const [academicYear, setAcademicYear] = useState("2026-2027");
  const [loading, setLoading] = useState(false);
  const [lookupMessage, setLookupMessage] = useState<string>("");
  const [submittedSuccessfully, setSubmittedSuccessfully] = useState(false);
  const [gradeParseState, setGradeParseState] = useState<GradeParseState>({
    status: "idle",
  });

  // Duplicate submission guard state (DEF-009)
  const [duplicatePrompt, setDuplicatePrompt] = useState<{
    studentNumber: string;
    existingStatus: string;
  } | null>(null);
  const [overwriteConfirmed, setOverwriteConfirmed] = useState(false);

  // Scholarship history for old/returning students
  const [scholarshipHistory, setScholarshipHistory] = useState<
    Array<{
      syTerm: string;
      type: string;
      coverage: string;
      percentage: string;
      remarks: string;
    }>
  >([]);

  const [formData, setFormData] = useState({
    lastName: "",
    firstName: "",
    middleName: "",
    studentNumber: "",
    contactNumber: "",
    permanentAddress: "",
    email: "",
    // Partner Program Fields (GSIS / Pag-IBIG)
    classification: "Member",
    memberName: "",
    memberCardNo: "",
    memberRelationship: "",
  });

  const [gradeFile, setGradeFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string>("");
  const [extraFiles, setExtraFiles] = useState<Record<string, File | null>>({});
  const [extraDocErrors, setExtraDocErrors] = useState<Record<string, string>>(
    {},
  );
  const [privacyAgreed, setPrivacyAgreed] = useState(false);
  const [privacyError, setPrivacyError] = useState("");

  const requiredExtraDocs = useMemo(
    () => getRequiredExtraDocs(selectedProgram, applicantType),
    [selectedProgram, applicantType],
  );

  // Returning student lookup via Student Number (Old Student Path)
  const handleStudentNumberBlur = async () => {
    if (applicantType !== "old") return;
    const studentNum = formData.studentNumber.trim();
    if (!studentNum) return;

    setLookupMessage("Checking student records for auto-fill...");

    const { data, error } = await supabase
      .from("student_info")
      .select(
        "student_name, program, contact_number, student_email, address, scholarship_history",
      )
      .eq("student_number", studentNum)
      .maybeSingle();

    if (!error && data) {
      const nameParts = data.student_name
        ? data.student_name.trim().split(" ")
        : ["", "", ""];
      setFormData((prev) => ({
        ...prev,
        firstName: nameParts[0] || "",
        middleName: nameParts.length > 2 ? nameParts[1] : "",
        lastName:
          nameParts.length > 2
            ? nameParts[nameParts.length - 1]
            : nameParts[1] || "",
        contactNumber: data.contact_number || prev.contactNumber,
        permanentAddress: data.address || prev.permanentAddress,
        email: data.student_email || prev.email,
      }));
      if (data.program) setEnrolledProgram(data.program);
      if (data.scholarship_history) {
        setScholarshipHistory(data.scholarship_history);
      }
      setLookupMessage("Returning student record found! Details auto-filled.");
    } else {
      setLookupMessage("No existing record found for this Student Number.");
    }

    setTimeout(() => setLookupMessage(""), 4000);
  };

  const isSHSOnly = academicLevel === "Senior High School";
  const isGSIS = selectedProgram === "GSIS Educational Assistance";
  const isPagIBIG = selectedProgram === "Pag-IBIG Educational Assistance";

  const handleLevelChange = (level: string) => {
    setAcademicLevel(level);
    if (level === "Senior High School") {
      setSelectedProgram("SHS Open Scholarship");
      setEnrolledProgram("ABM");
    } else {
      setSelectedProgram("Tertiary Open Scholarship");
      setEnrolledProgram("BSIT");
    }
    setExtraFiles({});
    setExtraDocErrors({});
  };

  const handleProgramChange = (program: string) => {
    setSelectedProgram(program);
    setExtraFiles({});
    setExtraDocErrors({});
  };

  const handleInputChange = useCallback(
    (
      e: React.ChangeEvent<
        HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
      >,
    ) => {
      const { name, value } = e.target;
      if (name === "studentNumber") {
        setDuplicatePrompt(null);
        setOverwriteConfirmed(false);
      }
      setFormData((prev) => ({ ...prev, [name]: value }));
    },
    [],
  );

  const validateSingleFile = (
    file: File | undefined,
    onError: (msg: string) => void,
    onSuccess: (validFile: File | null) => void,
    emptyMsg: string,
    inputEl?: HTMLInputElement,
  ) => {
    if (!file) {
      onSuccess(null);
      onError(emptyMsg);
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      const msg =
        "File size exceeds 5MB limit. Please upload a compressed document.";
      onError(msg);
      alert(msg);
      if (inputEl) inputEl.value = "";
      onSuccess(null);
      return;
    }

    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    const allowedExtension = ["png", "jpg", "jpeg", "webp", "pdf"].includes(
      extension,
    );
    if (!ALLOWED_GRADE_MIME.includes(file.type) && !allowedExtension) {
      const msg = "Please upload a PNG, JPG, WEBP, or PDF document.";
      onError(msg);
      alert(msg);
      if (inputEl) inputEl.value = "";
      onSuccess(null);
      return;
    }

    onError("");
    onSuccess(file);
  };

  const handleFileValidation = (
    e: React.ChangeEvent<HTMLInputElement>,
    setFile: (f: File | null) => void,
  ) => {
    validateSingleFile(
      e.target.files?.[0],
      setFileError,
      setFile,
      "Please attach your Student Grade Report document.",
      e.target,
    );
  };

  const handleExtraFileChange = (
    docKey: string,
    label: string,
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    validateSingleFile(
      e.target.files?.[0],
      (msg) => setExtraDocErrors((prev) => ({ ...prev, [docKey]: msg })),
      (validFile) =>
        setExtraFiles((prev) => ({ ...prev, [docKey]: validFile })),
      `Please attach ${label}.`,
      e.target,
    );
  };

  const parseGradeReport = async (studentNumber: string) => {
    setGradeParseState({ status: "processing" });

    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    try {
      const invokePromise = supabase.functions.invoke("parse-grade", {
        body: { studentNumber },
      });

      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(
          () => reject(new Error("Grade extraction timed out.")),
          AI_PARSE_TIMEOUT_MS,
        );
      });

      const { data, error } = await Promise.race([
        invokePromise,
        timeoutPromise,
      ]);
      if (timeoutId) clearTimeout(timeoutId);
      if (error) throw error;

      const subjects: ParsedSubject[] = Array.isArray(data?.subjects)
        ? data.subjects
        : [];

      if (!data?.ok || subjects.length === 0) {
        await supabase
          .from("application")
          .update({
            status: "Pending Checker",
            updated_at: new Date().toISOString(),
          })
          .eq("student_number", studentNumber);

        setGradeParseState({
          status: "failed",
          message:
            data?.error ||
            "No readable grades found in the uploaded file. Routed to Checker review.",
        });
        return;
      }

      const screening = data?.screening;
      const screeningResult: "PASS" | "DECLINED" =
        screening?.passed === false ? "DECLINED" : "PASS";
      const screeningReason =
        typeof screening?.reason === "string"
          ? screening.reason
          : screeningResult === "DECLINED"
            ? "Failed grade eligibility check."
            : "Passed grade check; queued for Checker.";

      setGradeParseState({
        status: "done",
        subjects,
        term: typeof data.term === "string" ? data.term : undefined,
        screeningResult,
        screeningReason,
      });
    } catch (err) {
      if (timeoutId) clearTimeout(timeoutId);
      await supabase
        .from("application")
        .update({
          status: "Pending Checker",
          updated_at: new Date().toISOString(),
        })
        .eq("student_number", studentNumber);

      setGradeParseState({
        status: "failed",
        message:
          err instanceof Error
            ? `${err.message} Routed to Checker review.`
            : "Grade extraction failed. Routed to Checker review.",
      });
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedStudentNumber = formData.studentNumber.trim();
    if (!trimmedStudentNumber) {
      alert("Please provide your Student Number.");
      return;
    }

    if (!gradeFile) {
      setFileError(
        "Please attach your Student Grade Report document before submitting.",
      );
      return;
    }

    const nextDocErrors: Record<string, string> = {};
    for (const doc of requiredExtraDocs) {
      if (doc.required && !extraFiles[doc.key]) {
        nextDocErrors[doc.key] = `Please attach ${doc.label}.`;
      }
    }
    if (Object.keys(nextDocErrors).length > 0) {
      setExtraDocErrors(nextDocErrors);
      return;
    }

    if (!privacyAgreed) {
      setPrivacyError(
        "You must agree to the Data Privacy consent before submitting your application.",
      );
      return;
    }

    setFileError("");
    setExtraDocErrors({});
    setPrivacyError("");
    setLoading(true);

    try {
      // Guard against silently overwriting an existing application for the same Student Number (DEF-009)
      if (!overwriteConfirmed) {
        const { data: existingApp, error: lookupErr } = await supabase
          .from("application")
          .select("id, status")
          .eq("student_number", trimmedStudentNumber)
          .maybeSingle();

        if (!lookupErr && existingApp) {
          setDuplicatePrompt({
            studentNumber: trimmedStudentNumber,
            existingStatus: existingApp.status || "Existing Application",
          });
          setLoading(false);
          return;
        }
      }

      const safeStudentNumber = trimmedStudentNumber.replace(
        /[^a-zA-Z0-9_-]/g,
        "_",
      );
      const fileExt = (gradeFile.name.split(".").pop() || "png").toLowerCase();
      const fileName = `${safeStudentNumber}/Grades_${Date.now()}.${fileExt}`;
      const contentType =
        gradeFile.type ||
        (fileExt === "pdf"
          ? "application/pdf"
          : `image/${fileExt === "jpg" ? "jpeg" : fileExt}`);

      const { error: uploadError } = await supabase.storage
        .from("scholarship-docs")
        .upload(fileName, gradeFile, {
          upsert: false,
          contentType,
        });

      if (uploadError) {
        throw new Error(`Grade upload failed: ${uploadError.message}`);
      }

      const gradePath = fileName;
      const extraDocPaths: Record<string, string> = {};

      for (const doc of requiredExtraDocs) {
        const docFile = extraFiles[doc.key];
        if (!docFile) continue;

        const docExt = (docFile.name.split(".").pop() || "png").toLowerCase();
        const docStoragePath = `${safeStudentNumber}/${doc.key}_${Date.now()}.${docExt}`;
        const docMime =
          docFile.type ||
          (docExt === "pdf"
            ? "application/pdf"
            : `image/${docExt === "jpg" ? "jpeg" : docExt}`);

        const { error: extraUploadError } = await supabase.storage
          .from("scholarship-docs")
          .upload(docStoragePath, docFile, {
            upsert: false,
            contentType: docMime,
          });

        if (extraUploadError) {
          throw new Error(
            `${doc.label} upload failed: ${extraUploadError.message}`,
          );
        }

        extraDocPaths[doc.key] = docStoragePath;
      }

      const payloadData = {
        applicantType,
        academicLevel,
        selectedProgram,
        enrolledProgram,
        term,
        academicYear,
        scholarshipHistory: applicantType === "old" ? scholarshipHistory : [],
        privacyAgreed: true,
        privacyConsentAt: new Date().toISOString(),
        formData: {
          ...formData,
          studentNumber: trimmedStudentNumber,
          gradePath,
          extraDocPaths,
        },
      };

      // Upsert student info
      const { error: studentInfoError } = await supabase
        .from("student_info")
        .upsert(
          {
            student_number: trimmedStudentNumber,
            student_name:
              `${formData.firstName} ${formData.middleName} ${formData.lastName}`
                .replace(/\s+/g, " ")
                .trim(),
            student_email: formData.email,
            program: enrolledProgram,
            contact_number: formData.contactNumber,
            address: formData.permanentAddress,
          },
          { onConflict: "student_number" },
        );

      if (studentInfoError) {
        throw new Error(
          `Student record save failed: ${studentInfoError.message}`,
        );
      }

      // Insert/Upsert application into evaluation pipeline
      const { error: appError } = await supabase.from("application").upsert(
        {
          student_number: trimmedStudentNumber,
          status: "Pending Filter",
          form_data: payloadData,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "student_number" },
      );

      if (appError) {
        throw new Error(`Application save failed: ${appError.message}`);
      }

      setDuplicatePrompt(null);
      setOverwriteConfirmed(false);
      setSubmittedSuccessfully(true);

      if (gradePath && import.meta.env.VITE_GRADE_PARSING !== "off") {
        void parseGradeReport(trimmedStudentNumber);
      } else {
        setGradeParseState({
          status: "failed",
          message:
            "Automated grade parsing is disabled; application queued for Checker review.",
        });
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "An unexpected error occurred.";
      alert("Submission failed: " + message);
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmOverwrite = () => {
    setOverwriteConfirmed(true);
    setDuplicatePrompt(null);
    setTimeout(() => {
      formRef.current?.requestSubmit();
    }, 0);
  };

  if (submittedSuccessfully) {
    return (
      <div className="max-w-2xl mx-auto py-16 px-6 text-center animate-fadeIn">
        <div className="bg-white border border-slate-300 rounded-xl p-10 shadow-sm space-y-6">
          <div className="w-16 h-16 bg-green-100 text-green-600 rounded-full flex items-center justify-center mx-auto text-2xl font-bold">
            ✓
          </div>
          <h1 className="text-2xl font-extrabold text-slate-900">
            Application Successfully Submitted!
          </h1>
          <p className="text-xs text-slate-600 leading-relaxed">
            Your Scholarship Application Form (SAF) has been submitted
            successfully. It is now queued for automated requirement filtering,
            checker review, and validator approval.
          </p>

          {gradeParseState.status === "processing" && (
            <p className="text-xs font-medium text-blue-700">
              Extracting grades from your uploaded report...
            </p>
          )}

          {gradeParseState.status === "done" && (
            <div className="text-left bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs space-y-2">
              <p className="font-bold text-slate-900">
                Grades extracted from your report
              </p>
              <ul className="space-y-1">
                {gradeParseState.subjects.map((subject, index) => (
                  <li
                    key={`${subject.name}-${index}`}
                    className="flex justify-between gap-4"
                  >
                    <span className="text-slate-700">{subject.name}</span>
                    <span className="font-semibold text-slate-900">
                      {subject.grade}
                    </span>
                  </li>
                ))}
              </ul>
              {gradeParseState.screeningReason && (
                <p
                  className={`font-semibold pt-1 ${
                    gradeParseState.screeningResult === "DECLINED"
                      ? "text-red-700"
                      : "text-emerald-700"
                  }`}
                >
                  {gradeParseState.screeningReason}
                </p>
              )}
              {gradeParseState.term && (
                <p className="text-slate-500">{gradeParseState.term}</p>
              )}
            </div>
          )}

          {gradeParseState.status === "failed" && (
            <div className="text-left text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
              Your file was saved, but we could not read the grades
              automatically. An admin will review the uploaded document.
              <span className="block text-[10px] text-amber-600 mt-1">
                {gradeParseState.message}
              </span>
            </div>
          )}

          <div className="pt-4 flex items-center justify-center gap-3">
            <button
              onClick={() => navigate("/tracker")}
              className="bg-blue-700 hover:bg-blue-800 text-white font-bold text-xs py-3 px-6 rounded transition shadow cursor-pointer"
            >
              Track Your Application Status &rarr;
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto py-10 px-6 text-slate-800 font-sans">
      <div className="bg-white border-2 border-slate-800 rounded-lg p-8 shadow-md">
        {/* Form Header */}
        <div className="text-center border-b-2 border-slate-800 pb-6 mb-6">
          <div className="flex justify-between items-center text-[11px] font-bold text-slate-600 mb-2">
            <span>STI COLLEGE ORTIGAS-CAINTA</span>
            <span>Ticket No: ___________</span>
          </div>
          <h1 className="text-xl font-extrabold text-blue-900 tracking-wide uppercase">
            Scholarship Application &amp; Renewal Form (SAF)
          </h1>
          <p className="text-[11px] text-slate-600 mt-1 italic">
            Please fill out this form completely. Select your applicant path
            below.
          </p>
        </div>

        {/* Applicant Path Selector (New vs. Returning Student) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setApplicantType("new")}
            className={`p-3 rounded-lg border text-left transition cursor-pointer ${
              applicantType === "new"
                ? "border-blue-700 bg-blue-50 text-blue-900 font-bold"
                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            <div className="text-xs font-extrabold uppercase">
              New Applicant
            </div>
            <div className="text-[11px] text-slate-600 mt-0.5">
              First-time scholarship application
            </div>
          </button>

          <button
            type="button"
            onClick={() => setApplicantType("old")}
            className={`p-3 rounded-lg border text-left transition cursor-pointer ${
              applicantType === "old"
                ? "border-blue-700 bg-blue-50 text-blue-900 font-bold"
                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            <div className="text-xs font-extrabold uppercase">
              Returning / Old Student
            </div>
            <div className="text-[11px] text-slate-600 mt-0.5">
              Auto-fill details &amp; view prior scholarship history
            </div>
          </button>
        </div>

        <form
          ref={formRef}
          className="space-y-6 text-xs mt-6"
          onSubmit={handleFormSubmit}
        >
          {/* Academic Level, Term (1 or 2), & Program */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 p-4 border border-slate-300 rounded">
            <div>
              <span className="block font-bold text-slate-700 mb-1">
                Academic Level:
              </span>
              <div className="flex gap-4 mt-1">
                <label className="flex items-center gap-1.5 cursor-pointer font-medium">
                  <input
                    type="radio"
                    name="academicLevel"
                    checked={academicLevel === "Senior High School"}
                    onChange={() => handleLevelChange("Senior High School")}
                  />
                  Senior High School
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer font-medium">
                  <input
                    type="radio"
                    name="academicLevel"
                    checked={academicLevel === "Tertiary"}
                    onChange={() => handleLevelChange("Tertiary")}
                  />
                  Tertiary
                </label>
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Term &amp; Academic Year:
              </label>
              <div className="flex gap-2">
                <select
                  value={term}
                  onChange={(e) => setTerm(e.target.value)}
                  className="w-1/2 border border-slate-300 p-1.5 bg-white rounded font-medium"
                >
                  <option value="Term 1">Term 1</option>
                  <option value="Term 2">Term 2</option>
                </select>
                <input
                  type="text"
                  value={academicYear}
                  onChange={(e) => setAcademicYear(e.target.value)}
                  className="w-1/2 border border-slate-300 p-1.5 bg-white rounded font-medium text-center"
                  placeholder="2026-2027"
                />
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Scholarship Program:
              </label>
              <select
                value={selectedProgram}
                onChange={(e) => handleProgramChange(e.target.value)}
                className="w-full border border-slate-300 p-1.5 bg-white rounded font-medium"
              >
                {isSHSOnly ? (
                  <>
                    <option value="SHS Open Scholarship">
                      SHS Open Scholarship (Renewal/New)
                    </option>
                    <option value="SHS President's Honors List">
                      SHS President&apos;s Honors List
                    </option>
                    <option value="Sibling Scholarship">
                      Sibling Scholarship
                    </option>
                    <option value="GSIS Educational Assistance">
                      GSIS Educational Assistance
                    </option>
                    <option value="Pag-IBIG Educational Assistance">
                      Pag-IBIG Educational Assistance
                    </option>
                  </>
                ) : (
                  <>
                    <option value="Tertiary Open Scholarship">
                      Tertiary Open Scholarship (Renewal/New)
                    </option>
                    <option value="President's Honors List">
                      President&apos;s Honors List
                    </option>
                    <option value="Alumni Scholarship">
                      Alumni Scholarship
                    </option>
                    <option value="Sibling Scholarship">
                      Sibling Scholarship
                    </option>
                    <option value="GSIS Educational Assistance">
                      GSIS Educational Assistance
                    </option>
                    <option value="Pag-IBIG Educational Assistance">
                      Pag-IBIG Educational Assistance
                    </option>
                  </>
                )}
              </select>
            </div>
          </div>

          {/* Section I: Student Details */}
          <div className="border border-slate-300 rounded p-5 space-y-4">
            <div className="flex justify-between items-center border-b border-slate-200 pb-2">
              <h2 className="font-bold text-blue-900 uppercase text-[13px]">
                I. Student Details
              </h2>
              {lookupMessage && (
                <span className="text-blue-700 font-bold animate-pulse text-[11px]">
                  {lookupMessage}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">
                  Student Number *{" "}
                  {applicantType === "old" && (
                    <span className="text-blue-600 font-bold">
                      (Type &amp; click outside)
                    </span>
                  )}
                </label>
                <input
                  type="text"
                  name="studentNumber"
                  value={formData.studentNumber}
                  onChange={handleInputChange}
                  onBlur={handleStudentNumberBlur}
                  required
                  placeholder={
                    applicantType === "old"
                      ? "Enter student ID"
                      : "Enter student number"
                  }
                  className="w-full border border-slate-300 p-2 rounded bg-white font-medium"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">
                  Last Name *
                </label>
                <input
                  type="text"
                  name="lastName"
                  value={formData.lastName}
                  onChange={handleInputChange}
                  required
                  placeholder="Last Name"
                  className="w-full border border-slate-300 p-2 rounded bg-white font-medium"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">
                  First Name *
                </label>
                <input
                  type="text"
                  name="firstName"
                  value={formData.firstName}
                  onChange={handleInputChange}
                  required
                  placeholder="First Name"
                  className="w-full border border-slate-300 p-2 rounded bg-white font-medium"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">
                  Middle Name
                </label>
                <input
                  type="text"
                  name="middleName"
                  value={formData.middleName}
                  onChange={handleInputChange}
                  placeholder="Middle Name"
                  className="w-full border border-slate-300 p-2 rounded bg-white font-medium"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">
                  Program / Track / Strand *
                </label>
                <select
                  value={enrolledProgram}
                  onChange={(e) => setEnrolledProgram(e.target.value)}
                  className="w-full border border-slate-300 p-2 rounded bg-white font-medium"
                >
                  {isSHSOnly ? (
                    <>
                      <option value="ABM">
                        ABM / Business and Entrepreneurship
                      </option>
                      <option value="HUMSS">HUMSS / Academic Track</option>
                      <option value="STEM">STEM (ETM &amp; HAS)</option>
                      <option value="ICT-SCPT">
                        ICT Support &amp; Computer Programming (TVL)
                      </option>
                      <option value="HTTO">
                        Hospitality &amp; Tourism (HTTO)
                      </option>
                      <option value="CADT">
                        Creative Arts &amp; Design Technology (CADT)
                      </option>
                    </>
                  ) : (
                    <>
                      <option value="BSIT">
                        Bachelor of Science in Information Technology (BSIT)
                      </option>
                      <option value="BSCS">
                        Bachelor of Science in Computer Science (BSCS)
                      </option>
                      <option value="BSCPE">
                        Bachelor of Science in Computer Engineering (BSCpE)
                      </option>
                      <option value="BSA">
                        Bachelor of Science in Accountancy (BSA)
                      </option>
                      <option value="BSMA">
                        Bachelor of Science in Management Accounting (BSMA)
                      </option>
                      <option value="BSHM">
                        Bachelor of Science in Hospitality Management (BSHM)
                      </option>
                      <option value="BSTM">
                        Bachelor of Science in Tourism Management (BSTM)
                      </option>
                      <option value="BMMA">
                        Bachelor of Multimedia Arts (BMMA)
                      </option>
                      <option value="BACOMM">
                        Bachelor of Arts in Communication (BACOMM)
                      </option>
                      <option value="BAPSYCH">
                        Bachelor of Arts in Psychology (BAPSYCH)
                      </option>
                      <option value="BSCRIM">
                        Bachelor of Science in Criminology (BSCRIM)
                      </option>
                    </>
                  )}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">
                  Contact Number *
                </label>
                <input
                  type="text"
                  name="contactNumber"
                  value={formData.contactNumber}
                  onChange={handleInputChange}
                  required
                  placeholder="09123456789"
                  className="w-full border border-slate-300 p-2 rounded bg-white font-medium"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">
                  Email Address (for Outlook/SMS) *
                </label>
                <input
                  type="email"
                  name="email"
                  value={formData.email}
                  onChange={handleInputChange}
                  required
                  placeholder="student@ortigascainta.sti.edu"
                  className="w-full border border-slate-300 p-2 rounded bg-white font-medium"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-600 mb-1">
                Permanent Address *
              </label>
              <input
                type="text"
                name="permanentAddress"
                value={formData.permanentAddress}
                onChange={handleInputChange}
                required
                placeholder="House No., Street, Subdivision, Barangay, City/Municipality"
                className="w-full border border-slate-300 p-2 rounded bg-white font-medium"
              />
            </div>
          </div>

          {/* Conditional Partner Program Section: GSIS or Pag-IBIG Form Details */}
          {(isGSIS || isPagIBIG) && (
            <div className="border border-blue-300 bg-blue-50/40 rounded p-5 space-y-4">
              <h2 className="font-bold text-blue-900 uppercase text-[13px] border-b border-blue-200 pb-2">
                {isGSIS
                  ? "GSIS Educational Assistance Program Details"
                  : "Pag-IBIG Educational Assistance Program Details"}
              </h2>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Classification / Relation *
                  </label>
                  <select
                    name="classification"
                    value={formData.classification}
                    onChange={handleInputChange}
                    className="w-full border border-slate-300 p-2 rounded bg-white font-medium"
                  >
                    {isGSIS ? (
                      <>
                        <option value="GSIS Member">GSIS Member</option>
                        <option value="GSIS Pensioner">GSIS Pensioner</option>
                        <option value="GSIS Dependent">
                          GSIS Dependent (Member/Pensioner)
                        </option>
                        <option value="GSIS Survivor">
                          Qualified Survivor of Deceased GSIS Member
                        </option>
                      </>
                    ) : (
                      <>
                        <option value="Pag-IBIG Loyalty Cardholder">
                          Pag-IBIG Loyalty Cardholder
                        </option>
                        <option value="Pag-IBIG Loyalty Plus Cardholder">
                          Pag-IBIG Loyalty Plus Cardholder
                        </option>
                        <option value="Pag-IBIG Dependent">
                          Dependent of Pag-IBIG Member
                        </option>
                      </>
                    )}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {isGSIS
                      ? "GSIS UMID Card Number *"
                      : "Pag-IBIG Loyalty/Loyalty Plus Card Number *"}
                  </label>
                  <input
                    type="text"
                    name="memberCardNo"
                    value={formData.memberCardNo}
                    onChange={handleInputChange}
                    required
                    placeholder={
                      isGSIS
                        ? "Enter UMID card number"
                        : "Enter Loyalty card number"
                    }
                    className="w-full border border-slate-300 p-2 rounded bg-white font-medium"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {isGSIS
                      ? "Name of GSIS Member / Pensioner / Deceased *"
                      : "Name of Pag-IBIG Member / Cardholder *"}
                  </label>
                  <input
                    type="text"
                    name="memberName"
                    value={formData.memberName}
                    onChange={handleInputChange}
                    required
                    placeholder="Full Name of Member"
                    className="w-full border border-slate-300 p-2 rounded bg-white font-medium"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Relationship to Member (If Dependent)
                  </label>
                  <input
                    type="text"
                    name="memberRelationship"
                    value={formData.memberRelationship}
                    onChange={handleInputChange}
                    placeholder="e.g., Parent, Spouse, Child"
                    className="w-full border border-slate-300 p-2 rounded bg-white font-medium"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Section II: Scholarship History (Old Students Only) */}
          {applicantType === "old" && (
            <div className="border border-slate-300 rounded p-5 space-y-3 bg-blue-50/30">
              <h2 className="font-bold text-blue-900 uppercase text-[13px] border-b border-slate-200 pb-2">
                II. Scholarship History (Oldest to Latest) — Returning Student
                Record
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse border border-slate-300 bg-white">
                  <thead>
                    <tr className="bg-slate-100 text-[11px] text-slate-700">
                      <th className="border border-slate-300 p-2">
                        SY and TERM
                      </th>
                      <th className="border border-slate-300 p-2">
                        Type of Scholarship
                      </th>
                      <th className="border border-slate-300 p-2">Coverage</th>
                      <th className="border border-slate-300 p-2">
                        Percentage
                      </th>
                      <th className="border border-slate-300 p-2">REMARKS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scholarshipHistory.length > 0 ? (
                      scholarshipHistory.map((item, idx) => (
                        <tr key={idx} className="text-[11px]">
                          <td className="border border-slate-300 p-2">
                            {item.syTerm}
                          </td>
                          <td className="border border-slate-300 p-2">
                            {item.type}
                          </td>
                          <td className="border border-slate-300 p-2">
                            {item.coverage}
                          </td>
                          <td className="border border-slate-300 p-2">
                            {item.percentage}
                          </td>
                          <td className="border border-slate-300 p-2">
                            {item.remarks}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td
                          colSpan={5}
                          className="border border-slate-300 p-3 text-center text-slate-500 italic"
                        >
                          Enter your Student Number above and click outside to
                          load prior scholarship history records.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Section III: Document Attachments (Grade Report + Program Requirements) */}
          <div className="border border-slate-300 rounded p-5 space-y-4">
            <h2 className="font-bold text-blue-900 uppercase text-[13px] border-b border-slate-200 pb-2">
              III. Supporting Document Attachments ({selectedProgram} - Max 5MB
              each)
            </h2>

            <div className="border border-slate-200 p-3 rounded bg-slate-50">
              <label className="block font-semibold text-slate-700 mb-1">
                Student Grade Report Document *
              </label>
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg"
                required
                onChange={(e) => handleFileValidation(e, setGradeFile)}
                className="text-[11px] text-slate-500 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:bg-blue-100 file:text-blue-800 cursor-pointer"
              />
              {fileError && (
                <p className="text-[11px] font-semibold text-red-600 mt-1.5">
                  {fileError}
                </p>
              )}
            </div>

            {requiredExtraDocs.map((doc) => (
              <div
                key={doc.key}
                className="border border-slate-200 p-3 rounded bg-slate-50"
              >
                <label className="block font-semibold text-slate-700 mb-1">
                  {doc.label} {doc.required ? "*" : "(Optional for Returning)"}
                </label>
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg"
                  required={doc.required}
                  onChange={(e) => handleExtraFileChange(doc.key, doc.label, e)}
                  className="text-[11px] text-slate-500 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:bg-blue-100 file:text-blue-800 cursor-pointer"
                />
                {extraDocErrors[doc.key] && (
                  <p className="text-[11px] font-semibold text-red-600 mt-1.5">
                    {extraDocErrors[doc.key]}
                  </p>
                )}
              </div>
            ))}
          </div>

          {/* Privacy Consent Checkbox */}
          <div className="border border-slate-200 bg-slate-50 rounded p-4 space-y-1.5">
            <label className="flex items-start gap-2.5 cursor-pointer text-slate-700 font-medium">
              <input
                type="checkbox"
                required
                checked={privacyAgreed}
                onChange={(e) => {
                  setPrivacyAgreed(e.target.checked);
                  if (e.target.checked) setPrivacyError("");
                }}
                className="mt-0.5 cursor-pointer"
              />
              <span>
                I consent to the collection, processing, and storage of my
                personal information and uploaded documents for scholarship
                evaluation in accordance with the{" "}
                <Link
                  to="/privacy"
                  className="text-blue-700 underline font-semibold"
                >
                  Privacy Policy
                </Link>
                . *
              </span>
            </label>
            {privacyError && (
              <p className="text-[11px] font-semibold text-red-600">
                {privacyError}
              </p>
            )}
          </div>

          {/* Duplicate Application Warning Banner (DEF-009) */}
          {duplicatePrompt && (
            <div className="border border-amber-300 bg-amber-50 rounded-lg p-4 space-y-3">
              <p className="text-xs font-bold text-amber-900">
                Existing Application Found for Student Number{" "}
                {duplicatePrompt.studentNumber} (Status:{" "}
                {duplicatePrompt.existingStatus})
              </p>
              <p className="text-[11px] text-amber-800">
                Submitting again will replace your existing application record.
                Do you want to proceed with overwriting it?
              </p>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleConfirmOverwrite}
                  className="bg-amber-700 hover:bg-amber-800 text-white font-bold text-[11px] px-4 py-2 rounded transition cursor-pointer"
                >
                  Yes, Overwrite Existing Application
                </button>
                <button
                  type="button"
                  onClick={() => setDuplicatePrompt(null)}
                  className="border border-amber-400 text-amber-900 font-semibold text-[11px] px-4 py-2 rounded hover:bg-amber-100 transition cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Submit Action */}
          <div className="pt-4 flex justify-end">
            <button
              type="submit"
              disabled={loading}
              className="bg-blue-700 hover:bg-blue-800 text-white font-bold py-3 px-8 rounded shadow transition cursor-pointer text-xs"
            >
              {loading
                ? "Submitting Application..."
                : "Submit Scholarship Application →"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
