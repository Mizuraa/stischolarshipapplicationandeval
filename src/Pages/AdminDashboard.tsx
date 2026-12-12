import { useState, useEffect, useCallback, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";

type StaffRole = "Checker" | "Validator" | "Admin";

type ParsedSubject = {
  name: string;
  grade: number;
  units?: number;
};

type GradeReportRow = {
  application_id: string;
  status: "parsed" | "failed";
  parsed?: {
    subjects?: ParsedSubject[];
    term?: string;
  } | null;
  error?: string | null;
};

type ApplicationRow = {
  id: string;
  student_number: string;
  status: string;
  rejection_reason?: string | null;
  archived_at?: string | null;
  updated_at?: string | null;
  form_data?: {
    selectedProgram?: string;
    enrolledProgram?: string;
    academicLevel?: string;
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

const DOC_LABELS: Record<string, string> = {
  psa_birth_cert: "PSA Birth Certificate",
  entrance_result: "Entrance Exam Result",
  supporting_certificate: "Supporting Certificate",
  gsis_id_copy: "GSIS UMID / ID Copy",
  pagibig_card_copy: "Pag-IBIG Loyalty Card Copy",
};

function isSubjectFlagged(
  grade: number,
  allSubjects: ParsedSubject[],
): boolean {
  const numericGrade = Number(grade);
  if (Number.isNaN(numericGrade)) return true;

  const maxGrade = Math.max(
    ...allSubjects.map((s) => {
      const n = Number(s.grade);
      return Number.isNaN(n) ? 0 : n;
    }),
  );
  const isFivePointScale = maxGrade <= 5.0;
  return isFivePointScale ? numericGrade > 2.5 : numericGrade < 75;
}

function evaluateGradeRequirements(subjects: ParsedSubject[]): {
  status: "meets" | "below" | "unavailable";
  label: string;
  flaggedCount: number;
} {
  if (!subjects || subjects.length === 0) {
    return {
      status: "unavailable",
      label: "No Parsed Grades",
      flaggedCount: 0,
    };
  }

  const flaggedCount = subjects.filter((subj) =>
    isSubjectFlagged(Number(subj.grade), subjects),
  ).length;

  if (flaggedCount > 0) {
    return {
      status: "below",
      label: `Below Grade Threshold (${flaggedCount} flagged)`,
      flaggedCount,
    };
  }

  return {
    status: "meets",
    label: "Meets Grade Requirements",
    flaggedCount: 0,
  };
}

export default function AdminDashboard() {
  const navigate = useNavigate();

  const [applications, setApplications] = useState<ApplicationRow[]>([]);
  const [gradeReportsByAppId, setGradeReportsByAppId] = useState<
    Record<string, GradeReportRow>
  >({});
  const [loading, setLoading] = useState(true);
  const [activeRole, setActiveRole] = useState<StaffRole>("Checker");
  const [userEmail, setUserEmail] = useState<string>("");
  const [actionMsg, setActionMsg] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");

  // Archive, requirement & filter state
  const [archiveView, setArchiveView] = useState<"active" | "archived">(
    "active",
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [programFilter, setProgramFilter] = useState("ALL");
  const [requirementFilter, setRequirementFilter] = useState<
    "ALL" | "meets" | "below" | "unavailable"
  >("ALL");

  const [rejectionReasons, setRejectionReasons] = useState<
    Record<string, string>
  >({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openingDocPath, setOpeningDocPath] = useState<string | null>(null);

  const loadStaffProfile = useCallback(async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;

    setUserEmail(user.email ?? "");

    const { data: adminRow } = await supabase
      .from("admin_users")
      .select("role")
      .eq("user_id", user.id)
      .maybeSingle();

    const rawRole = (adminRow?.role ?? "").toLowerCase();
    if (rawRole === "admin") {
      setActiveRole("Admin");
    } else if (rawRole === "validator") {
      setActiveRole("Validator");
    } else {
      setActiveRole("Checker");
    }
  }, []);

  const fetchApplications = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const [appsRes, reportsRes] = await Promise.all([
        supabase
          .from("application")
          .select(
            "id, student_number, status, rejection_reason, archived_at, updated_at, form_data",
          )
          .order("updated_at", { ascending: false }),
        supabase
          .from("grade_reports")
          .select("application_id, status, parsed, error"),
      ]);

      if (appsRes.error) throw appsRes.error;
      setApplications(appsRes.data ?? []);

      if (!reportsRes.error && Array.isArray(reportsRes.data)) {
        const mapped: Record<string, GradeReportRow> = {};
        for (const report of reportsRes.data) {
          mapped[report.application_id] = report as GradeReportRow;
        }
        setGradeReportsByAppId(mapped);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load applications.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStaffProfile();
    void fetchApplications();
  }, [loadStaffProfile, fetchApplications]);

  const scopedByArchive = useMemo(() => {
    return applications.filter((row) =>
      archiveView === "archived" ? Boolean(row.archived_at) : !row.archived_at,
    );
  }, [applications, archiveView]);

  const programOptions = useMemo(() => {
    const set = new Set<string>();
    for (const row of scopedByArchive) {
      const prog = row.form_data?.selectedProgram?.trim();
      if (prog) set.add(prog);
    }
    return Array.from(set).sort();
  }, [scopedByArchive]);

  const filteredApplications = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return scopedByArchive.filter((row) => {
      if (statusFilter !== "ALL" && row.status !== statusFilter) {
        return false;
      }

      const prog = row.form_data?.selectedProgram ?? "";
      if (programFilter !== "ALL" && prog !== programFilter) {
        return false;
      }

      if (requirementFilter !== "ALL") {
        const subjects = gradeReportsByAppId[row.id]?.parsed?.subjects ?? [];
        const evalResult = evaluateGradeRequirements(subjects);
        if (evalResult.status !== requirementFilter) {
          return false;
        }
      }

      if (!q) return true;

      const fullName = [
        row.form_data?.formData?.firstName,
        row.form_data?.formData?.middleName,
        row.form_data?.formData?.lastName,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      const email = (row.form_data?.formData?.email ?? "").toLowerCase();
      const studentNum = row.student_number.toLowerCase();

      return (
        studentNum.includes(q) || fullName.includes(q) || email.includes(q)
      );
    });
  }, [
    scopedByArchive,
    searchQuery,
    statusFilter,
    programFilter,
    requirementFilter,
    gradeReportsByAppId,
  ]);

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    navigate("/login", { replace: true });
  };

  const handleOpenDocument = async (storagePath: string) => {
    if (!storagePath) return;
    setErrorMsg("");
    setOpeningDocPath(storagePath);

    try {
      const { data, error } = await supabase.storage
        .from("scholarship-docs")
        .createSignedUrl(storagePath, 300);

      if (error || !data?.signedUrl) {
        throw new Error(
          error?.message || "Unable to generate secure document preview link.",
        );
      }

      window.open(data.signedUrl, "_blank", "noopener,noreferrer");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not open document.",
      );
    } finally {
      setOpeningDocPath(null);
    }
  };

  const handleStatusUpdate = async (
    row: ApplicationRow,
    nextStatus: "Pending Validator" | "Approved" | "Declined",
  ) => {
    setErrorMsg("");
    setActionMsg("");

    const reasonText = (rejectionReasons[row.id] ?? "").trim();
    if (nextStatus === "Declined" && !reasonText) {
      setErrorMsg(
        `Please enter a rejection reason before declining ${row.student_number}.`,
      );
      return;
    }

    setBusyId(row.id);
    try {
      const updates: {
        status: string;
        rejection_reason: string | null;
        updated_at: string;
      } = {
        status: nextStatus,
        rejection_reason: nextStatus === "Declined" ? reasonText : null,
        updated_at: new Date().toISOString(),
      };

      const { error } = await supabase
        .from("application")
        .update(updates)
        .eq("id", row.id);

      if (error) throw error;

      setApplications((prev) =>
        prev.map((item) =>
          item.id === row.id ? { ...item, ...updates } : item,
        ),
      );
      setActionMsg(
        `Updated ${row.student_number} to "${nextStatus}" (${activeRole}).`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not update status.",
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleArchive = async (row: ApplicationRow) => {
    setErrorMsg("");
    setActionMsg("");
    setBusyId(row.id);

    const shouldArchive = !row.archived_at;
    const nextArchivedAt = shouldArchive ? new Date().toISOString() : null;
    const nextUpdatedAt = new Date().toISOString();

    try {
      const { error } = await supabase
        .from("application")
        .update({
          archived_at: nextArchivedAt,
          updated_at: nextUpdatedAt,
        })
        .eq("id", row.id);

      if (error) throw error;

      setApplications((prev) =>
        prev.map((item) =>
          item.id === row.id
            ? {
                ...item,
                archived_at: nextArchivedAt,
                updated_at: nextUpdatedAt,
              }
            : item,
        ),
      );
      setActionMsg(
        shouldArchive
          ? `Archived record for ${row.student_number}.`
          : `Restored record for ${row.student_number} to active queue.`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : shouldArchive
            ? "Failed to archive record."
            : "Failed to restore record.",
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteRecord = async (row: ApplicationRow) => {
    setErrorMsg("");
    setActionMsg("");
    setBusyId(row.id);

    try {
      await supabase
        .from("grade_reports")
        .delete()
        .eq("application_id", row.id);

      const { error } = await supabase
        .from("application")
        .delete()
        .eq("id", row.id);

      if (error) throw error;

      setApplications((prev) => prev.filter((item) => item.id !== row.id));
      setGradeReportsByAppId((prev) => {
        const copy = { ...prev };
        delete copy[row.id];
        return copy;
      });
      setConfirmDeleteId(null);
      setActionMsg(`Deleted record for ${row.student_number}.`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to delete record.",
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="max-w-6xl mx-auto py-8 px-6 text-slate-800 font-sans space-y-6">
      {/* Top Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-extrabold text-blue-900 uppercase tracking-wide">
            Scholarship Evaluation Console
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {userEmail
              ? `Signed in as ${userEmail}`
              : "Authorized Staff Portal"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="px-3 py-1 rounded-full bg-blue-100 text-blue-900 font-bold">
            Role: {activeRole}
          </span>

          <div className="inline-flex rounded border border-slate-300 overflow-hidden bg-white">
            <button
              type="button"
              onClick={() => setArchiveView("active")}
              className={`px-3 py-1.5 font-semibold cursor-pointer ${
                archiveView === "active"
                  ? "bg-blue-700 text-white"
                  : "text-slate-700 hover:bg-slate-50"
              }`}
            >
              Active
            </button>
            <button
              type="button"
              onClick={() => setArchiveView("archived")}
              className={`px-3 py-1.5 font-semibold cursor-pointer ${
                archiveView === "archived"
                  ? "bg-amber-700 text-white"
                  : "text-slate-700 hover:bg-slate-50"
              }`}
            >
              Archived
            </button>
          </div>

          <button
            type="button"
            onClick={() => void fetchApplications()}
            className="border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold px-3 py-1.5 rounded transition cursor-pointer"
          >
            Refresh
          </button>

          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="bg-slate-800 hover:bg-slate-900 text-white font-bold px-3.5 py-1.5 rounded transition cursor-pointer"
          >
            Sign Out
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-3.5 text-xs font-semibold">
          {errorMsg}
        </div>
      )}

      {actionMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg p-3.5 text-xs font-semibold">
          {actionMsg}
        </div>
      )}

      {/* Search & Filter Controls + Applications Queue */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
          <div className="md:col-span-4">
            <label className="block font-semibold text-slate-700 mb-1">
              Search Student Number, Name, or Email
            </label>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by student number or name..."
              className="w-full border border-slate-300 rounded px-3 py-2 bg-white font-medium"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block font-semibold text-slate-700 mb-1">
              Grade Requirement
            </label>
            <select
              value={requirementFilter}
              onChange={(e) =>
                setRequirementFilter(
                  e.target.value as "ALL" | "meets" | "below" | "unavailable",
                )
              }
              className="w-full border border-slate-300 rounded px-3 py-2 bg-white font-medium"
            >
              <option value="ALL">All Grade Results</option>
              <option value="meets">Meets Grade Requirements</option>
              <option value="below">Below Grade Threshold</option>
              <option value="unavailable">No Parsed Grades</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">
              Pipeline Status
            </label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full border border-slate-300 rounded px-3 py-2 bg-white font-medium"
            >
              <option value="ALL">All Statuses</option>
              <option value="Pending Filter">Pending Filter</option>
              <option value="Pending Checker">Pending Checker</option>
              <option value="Pending Validator">Pending Validator</option>
              <option value="Approved">Approved</option>
              <option value="Declined">Declined</option>
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="block font-semibold text-slate-700 mb-1">
              Scholarship Program
            </label>
            <select
              value={programFilter}
              onChange={(e) => setProgramFilter(e.target.value)}
              className="w-full border border-slate-300 rounded px-3 py-2 bg-white font-medium"
            >
              <option value="ALL">All Programs</option>
              {programOptions.map((prog) => (
                <option key={prog} value={prog}>
                  {prog}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-slate-100 pt-3">
          <h2 className="text-sm font-extrabold text-slate-900 uppercase">
            {archiveView === "archived"
              ? "Archived Applications"
              : "Submitted Applications"}{" "}
            ({filteredApplications.length} of {scopedByArchive.length})
          </h2>
          {(searchQuery ||
            statusFilter !== "ALL" ||
            programFilter !== "ALL" ||
            requirementFilter !== "ALL") && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setStatusFilter("ALL");
                setProgramFilter("ALL");
                setRequirementFilter("ALL");
              }}
              className="text-xs text-blue-700 hover:underline font-semibold cursor-pointer"
            >
              Reset Filters
            </button>
          )}
        </div>

        {loading ? (
          <p className="text-xs text-slate-500 py-8 text-center">
            Loading applications...
          </p>
        ) : filteredApplications.length === 0 ? (
          <p className="text-xs text-slate-500 py-8 text-center">
            No matching applications found.
          </p>
        ) : (
          <div className="space-y-4 text-xs">
            {filteredApplications.map((row) => {
              const fullName = [
                row.form_data?.formData?.firstName,
                row.form_data?.formData?.middleName,
                row.form_data?.formData?.lastName,
              ]
                .filter(Boolean)
                .join(" ");

              const gradePath =
                row.form_data?.formData?.gradePath ??
                row.form_data?.gradePath ??
                "";
              const extraDocs = Object.entries(
                row.form_data?.formData?.extraDocPaths ??
                  row.form_data?.extraDocPaths ??
                  {},
              ).filter(([, path]) => Boolean(path));

              const gradeReport = gradeReportsByAppId[row.id];
              const parsedSubjects = gradeReport?.parsed?.subjects ?? [];
              const gradeEvaluation = evaluateGradeRequirements(parsedSubjects);
              const isBusy = busyId === row.id;
              const isConfirmingDelete = confirmDeleteId === row.id;

              return (
                <div
                  key={row.id}
                  className="border border-slate-200 rounded-lg p-4 bg-slate-50/60 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-extrabold text-slate-900 text-sm">
                        {row.student_number}
                      </span>
                      {fullName && (
                        <span className="text-slate-700 font-semibold ml-2">
                          — {fullName}
                        </span>
                      )}
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {row.form_data?.selectedProgram || "Program N/A"} •{" "}
                        {row.form_data?.enrolledProgram || "Track N/A"} •{" "}
                        {row.form_data?.term || ""}{" "}
                        {row.form_data?.academicYear || ""}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                          gradeEvaluation.status === "meets"
                            ? "bg-emerald-100 text-emerald-900"
                            : gradeEvaluation.status === "below"
                              ? "bg-red-100 text-red-900"
                              : "bg-slate-200 text-slate-700"
                        }`}
                      >
                        {gradeEvaluation.label}
                      </span>
                      {row.archived_at && (
                        <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900">
                          Archived
                        </span>
                      )}
                      <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-100 text-blue-900">
                        {row.status}
                      </span>
                    </div>
                  </div>

                  {/* Inline Grades & Requirement Check Panel */}
                  <div className="bg-white border border-slate-200 rounded p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-700 uppercase">
                        Grades &amp; Requirement Status
                        {parsedSubjects.length > 0
                          ? ` (${parsedSubjects.length} subjects)`
                          : ""}
                      </span>

                      <div className="flex flex-wrap gap-2">
                        {gradePath ? (
                          <button
                            type="button"
                            disabled={openingDocPath === gradePath}
                            onClick={() => void handleOpenDocument(gradePath)}
                            className="bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 font-semibold text-[11px] px-2.5 py-1 rounded transition cursor-pointer"
                          >
                            {openingDocPath === gradePath
                              ? "Opening..."
                              : "View Grade Report ↗"}
                          </button>
                        ) : (
                          <span className="text-[11px] text-red-600 font-semibold">
                            No Grade Report uploaded
                          </span>
                        )}

                        {extraDocs.map(([key, path]) => (
                          <button
                            key={key}
                            type="button"
                            disabled={openingDocPath === path}
                            onClick={() => void handleOpenDocument(path)}
                            className="bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 font-semibold text-[11px] px-2.5 py-1 rounded transition cursor-pointer"
                          >
                            {openingDocPath === path
                              ? "Opening..."
                              : `View ${DOC_LABELS[key] ?? key} ↗`}
                          </button>
                        ))}
                      </div>
                    </div>

                    {parsedSubjects.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
                        {parsedSubjects.map((subj, i) => {
                          const flagged = isSubjectFlagged(
                            Number(subj.grade),
                            parsedSubjects,
                          );
                          return (
                            <span
                              key={`${subj.name}-${i}`}
                              className={`text-[11px] px-2 py-0.5 rounded border font-medium ${
                                flagged
                                  ? "bg-red-50 border-red-200 text-red-800"
                                  : "bg-emerald-50 border-emerald-200 text-emerald-800"
                              }`}
                            >
                              {subj.name}: {subj.grade}{" "}
                              <span className="font-bold">
                                ({flagged ? "Below Req." : "Passed"})
                              </span>
                            </span>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-[11px] text-amber-700 pt-1 border-t border-slate-100">
                        {gradeReport?.error ||
                          "No parsed subject grades available yet for this application."}
                      </p>
                    )}
                  </div>

                  {row.rejection_reason && (
                    <p className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded px-3 py-1.5 font-medium">
                      Rejection Reason: {row.rejection_reason}
                    </p>
                  )}

                  {/* Rejection Reason Input + Workflow Actions */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center pt-1">
                    <div className="md:col-span-5">
                      <input
                        type="text"
                        value={
                          rejectionReasons[row.id] ?? row.rejection_reason ?? ""
                        }
                        onChange={(e) =>
                          setRejectionReasons((prev) => ({
                            ...prev,
                            [row.id]: e.target.value,
                          }))
                        }
                        placeholder="Required rejection reason when declining..."
                        className="w-full border border-slate-300 rounded px-3 py-1.5 bg-white text-xs"
                      />
                    </div>

                    <div className="md:col-span-7 flex flex-wrap items-center justify-end gap-2">
                      {(activeRole === "Checker" || activeRole === "Admin") && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void handleStatusUpdate(row, "Pending Validator")
                          }
                          className="bg-blue-700 hover:bg-blue-800 text-white font-bold px-3 py-1.5 rounded transition cursor-pointer"
                        >
                          Forward to Validator
                        </button>
                      )}

                      {(activeRole === "Validator" || activeRole === "Admin") && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void handleStatusUpdate(row, "Approved")
                          }
                          className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold px-3 py-1.5 rounded transition cursor-pointer"
                        >
                          Approve
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleStatusUpdate(row, "Declined")}
                        className="bg-red-600 hover:bg-red-700 text-white font-bold px-3 py-1.5 rounded transition cursor-pointer"
                      >
                        Decline
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleArchive(row)}
                        className="border border-amber-400 text-amber-900 hover:bg-amber-50 font-semibold px-3 py-1.5 rounded transition cursor-pointer"
                      >
                        {row.archived_at ? "Restore Record" : "Archive Record"}
                      </button>

                      {!isConfirmingDelete ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteId(row.id)}
                          className="border border-red-300 text-red-700 hover:bg-red-50 font-semibold px-3 py-1.5 rounded transition cursor-pointer"
                        >
                          Delete Record
                        </button>
                      ) : (
                        <div className="flex items-center gap-1.5 bg-red-100 border border-red-300 rounded px-2.5 py-1">
                          <span className="text-[11px] font-bold text-red-900">
                            Confirm delete?
                          </span>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDeleteRecord(row)}
                            className="bg-red-700 hover:bg-red-800 text-white font-bold px-2 py-0.5 rounded text-[11px] cursor-pointer"
                          >
                            Yes, Delete
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteId(null)}
                            className="bg-white border border-red-300 text-red-800 font-semibold px-2 py-0.5 rounded text-[11px] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
