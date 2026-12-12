import { useState, useEffect } from "react";
import { supabase } from "../lib/supabase";

type AdminAuthProps = {
  children: React.ReactNode;
};

export default function AdminAuthGate({ children }: AdminAuthProps) {
  const [checkingSession, setCheckingSession] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const verifyAdminRole = async (userId: string): Promise<boolean> => {
    const { data, error } = await supabase
      .from("admin_users")
      .select("role")
      .eq("user_id", userId)
      .maybeSingle();

    if (error) {
      return false;
    }

    const role = (data?.role ?? "").trim().toLowerCase();
    return role === "checker" || role === "validator" || role === "admin";
  };

  useEffect(() => {
    let active = true;

    const initSession = async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (!active) return;

        if (!session?.user) {
          setAuthenticated(false);
          return;
        }

        const isAuthorized = await verifyAdminRole(session.user.id);
        if (!isAuthorized) {
          await supabase.auth.signOut();
          if (active) setAuthenticated(false);
          return;
        }

        if (active) setAuthenticated(true);
      } finally {
        if (active) setCheckingSession(false);
      }
    };

    void initSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      if (!session?.user) {
        setAuthenticated(false);
        return;
      }
      void (async () => {
        const isAuthorized = await verifyAdminRole(session.user.id);
        if (!isAuthorized) {
          await supabase.auth.signOut();
          if (active) setAuthenticated(false);
        } else if (active) {
          setAuthenticated(true);
        }
      })();
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMsg("Please enter both email and password.");
      return;
    }

    setSubmitting(true);
    setErrorMsg("");

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      });

      if (error || !data.user) {
        setErrorMsg(error?.message || "Invalid email or password.");
        setAuthenticated(false);
        return;
      }

      const isAuthorized = await verifyAdminRole(data.user.id);
      if (!isAuthorized) {
        await supabase.auth.signOut();
        setErrorMsg(
          "This account is not authorized to access the scholarship evaluation portal.",
        );
        setAuthenticated(false);
        return;
      }

      setPassword("");
      setAuthenticated(true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Authentication failed.",
      );
      setAuthenticated(false);
    } finally {
      setSubmitting(false);
    }
  };

  if (checkingSession) {
    return (
      <div className="max-w-md mx-auto py-16 px-6 text-center text-xs text-slate-600">
        Verifying session...
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="max-w-md mx-auto py-14 px-6 text-slate-800 font-sans">
        <div className="bg-white border border-slate-300 rounded-xl p-7 shadow-sm space-y-5">
          <div>
            <h1 className="text-lg font-extrabold text-blue-900 uppercase tracking-wide">
              Evaluator & Admin Sign In
            </h1>
            <p className="text-xs text-slate-600 mt-1">
              Sign in with your authorized STI scholarship evaluation account.
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Email Address *
              </label>
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="evaluator@ortigascainta.sti.edu"
                className="w-full border border-slate-300 rounded px-3 py-2 bg-white font-medium"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Password *
              </label>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full border border-slate-300 rounded px-3 py-2 bg-white font-medium"
              />
            </div>

            {errorMsg && (
              <div className="bg-red-50 border border-red-200 text-red-700 rounded p-3 font-medium">
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full bg-blue-700 hover:bg-blue-800 text-white font-bold py-2.5 px-4 rounded transition cursor-pointer"
            >
              {submitting ? "Signing in..." : "Sign In"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
