import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";

export default function Login() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [loading, setLoading] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setLoading(true);

    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error || !data.user) {
      setLoading(false);
      setErrorMsg(error?.message || "Invalid staff credentials.");
      return;
    }

    const { data: adminRecord, error: adminError } = await supabase
      .from("admin_users")
      .select("role")
      .eq("user_id", data.user.id)
      .maybeSingle();

    setLoading(false);

    const rawRole = (adminRecord?.role ?? "").trim().toLowerCase();
    const isAuthorizedRole =
      rawRole === "checker" || rawRole === "validator" || rawRole === "admin";

    if (adminError || !isAuthorizedRole) {
      await supabase.auth.signOut();
      setErrorMsg("This account is not authorized for staff access.");
      return;
    }

    navigate("/admin", { replace: true });
  };

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-6 py-12 text-slate-800">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-8 shadow-sm">
        <h1 className="text-2xl font-extrabold text-slate-900">
          Evaluator & Admin Login
        </h1>
        <p className="text-xs text-slate-500 mt-1 mb-6">
          Sign in with your authorized STI scholarship staff account.
        </p>

        <form onSubmit={handleLogin} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Staff Email
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="staff@ortigas-cainta.sti.edu"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Password
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white"
            />
          </div>

          {errorMsg && (
            <p className="text-red-600 font-semibold text-[11px]">{errorMsg}</p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-blue-700 hover:bg-blue-800 text-white font-bold py-2.5 rounded-lg transition cursor-pointer"
          >
            {loading ? "Signing in..." : "Sign In"}
          </button>
        </form>
      </div>
    </div>
  );
}
