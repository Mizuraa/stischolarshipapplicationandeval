import {
  useState,
  useEffect,
  useCallback,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useSearchParams, Link } from "react-router-dom";
import { supabase } from "../lib/supabase";

type ApplicationRecord = {
  id?: string;
  student_number: string;
  status: string;
  rejection_reason?: string | null;
  updated_at?: string | null;
  form_data?: {
    applicantType?: string;
    academicLevel?: string;
    selectedProgram?: string;
    enrolledProgram?: string;
    term?: string;
    academicYear?: string;
    gradePath?: string;
    extraDocPaths?: Record<string, string>;
    formData?: {
      firstName?: string;
      middleName?: string;
      lastName?: string;
      email?: string;
      gradePath?: string;
      extraDocPaths?: Record<string, string>;
    };
  } | null;
};

type TrackerProps = {
  applicantType?: "new" | "old";
  setApplicantType?: Dispatch<SetStateAction<"new" | "old">>;
};

export default function Tracker({
  applicantType,
  setApplicantType,
}: TrackerProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = searchParams.get("studentNumber") ?? "";

  const [studentNumberInput, setStudentNumberInput] = useState(initialQuery);
  const [record, setRecord] = useState<ApplicationRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const lookupApplication = useCallback(async (rawNumber: string) => {
    const trimmed = rawNumber.trim();
    if (!trimmed) {
      setErrorMsg("Please enter a Student Number to check your status.");
      setRecord(null);
      setSearched(false);
      return;
    }

    setLoading(true);
    setErrorMsg("");
    setSearched(true);

    try {
      const { data, error } = await supabase
        .from("application")
        .select(
          "id, student_number, status, rejection_reason, updated_at, form_data",
        )
        .eq("student_number", trimmed)
        .maybeSingle();

      if (error) throw error;
      setRecord(data ?? null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Unable to look up application status right now.",
      );
      setRecord(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialQuery.trim()) {
      void lookupApplication(initialQuery);
    }
  }, [initialQuery, lookupApplication]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = studentNumberInput.trim();
    if (trimmed) {
      setSearchParams({ studentNumber: trimmed });
    } else {
      setSearchParams({});
    }
    void lookupApplication(trimmed);
  };

  const applicantFullName = [
    record?.form_data?.formData?.firstName,
    record?.form_data?.formData?.middleName,
    record?.form_data?.formData?.lastName,
  ]
    .filter(Boolean)
    .join(" ");

  const gradePath =
    record?.form_data?.formData?.gradePath ??
    record?.form_data?.gradePath ??
    "";

  const extraDocPaths =
    record?.form_data?.formData?.extraDocPaths ??
    record?.form_data?.extraDocPaths ??
    {};
  const extraDocCount = Object.values(extraDocPaths).filter(Boolean).length;

  return (
    <div className="max-w-3xl mx-auto py-10 px-6 text-slate-800 font-sans">
      <div className="bg-white border border-slate-300 rounded-xl p-6 md:p-8 shadow-sm space-y-6">
        <div>
          <h1 className="text-xl font-extrabold text-blue-900 uppercase tracking-wide">
            Scholarship Application Tracker
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Enter your STI Student Number to view the live status of your
            submitted application.
          </p>
        </div>

        {applicantType && setApplicantType && (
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
        )}

        <form
          onSubmit={handleSubmit}
          className="flex flex-col sm:flex-row gap-3"
        >
          <input
            type="text"
            value={studentNumberInput}
            onChange={(e) => setStudentNumberInput(e.target.value)}
            placeholder="Enter Student Number (e.g., 2000123456)"
            className="flex-1 border border-slate-300 rounded px-3.5 py-2.5 text-xs font-medium bg-white"
          />
          <button
            type="submit"
            disabled={loading}
            className="bg-blue-700 hover:bg-blue-800 text-white font-bold text-xs px-6 py-2.5 rounded transition cursor-pointer"
          >
            {loading ? "Searching..." : "Check Status"}
          </button>
        </form>

        {errorMsg && (
          <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg p-3.5 font-medium">
            {errorMsg}
          </div>
        )}

        {!loading && searched && !errorMsg && !record && (
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-5 text-xs text-slate-600 space-y-2">
            <p className="font-bold text-slate-800">
              No application record found for &ldquo;{studentNumberInput.trim()}
              &rdquo;.
            </p>
            <p>
              Double-check your Student Number or{" "}
              <Link
                to="/application"
                className="text-blue-700 underline font-semibold"
              >
                submit a new scholarship application
              </Link>
              .
            </p>
          </div>
        )}

        {record && (
          <div className="border border-slate-200 bg-slate-50 rounded-lg p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <p className="text-[11px] text-slate-500 font-semibold uppercase">
                  Student Number
                </p>
                <p className="text-sm font-extrabold text-slate-900">
                  {record.student_number}
                </p>
                {applicantFullName && (
                  <p className="text-slate-700 font-medium mt-0.5">
                    {applicantFullName}
                  </p>
                )}
              </div>

              <span className="px-3 py-1 rounded-full text-[11px] font-bold bg-blue-100 text-blue-900">
                {record.status}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <span className="text-slate-500 block">
                  Scholarship Program
                </span>
                <span className="font-semibold text-slate-800">
                  {record.form_data?.selectedProgram || "—"}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Enrolled Program</span>
                <span className="font-semibold text-slate-800">
                  {record.form_data?.enrolledProgram || "—"} (
                  {record.form_data?.academicLevel || "—"})
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">
                  Term &amp; Academic Year
                </span>
                <span className="font-semibold text-slate-800">
                  {record.form_data?.term || "—"} •{" "}
                  {record.form_data?.academicYear || "—"}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Uploaded Documents</span>
                <span className="font-semibold text-slate-800">
                  Grade Report
                  {gradePath ? " ✓" : " (Missing)"} • {extraDocCount} extra doc
                  {extraDocCount === 1 ? "" : "s"}
                </span>
              </div>
            </div>

            {record.rejection_reason && (
              <div className="bg-red-50 border border-red-200 text-red-800 rounded p-3">
                <span className="font-bold block mb-0.5">
                  Evaluation Notes / Reason:
                </span>
                <span>{record.rejection_reason}</span>
              </div>
            )}

            {record.updated_at && (
              <p className="text-[11px] text-slate-500">
                Last updated: {new Date(record.updated_at).toLocaleString()}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
