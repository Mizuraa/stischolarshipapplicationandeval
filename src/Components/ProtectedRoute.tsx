import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { supabase } from "../lib/supabase";

async function isAuthorizedAdmin(userId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("admin_users")
    .select("role")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) return false;
  const role = (data?.role ?? "").trim().toLowerCase();
  return role === "checker" || role === "validator" || role === "admin";
}

export default function ProtectedRoute({
  children,
}: {
  children: React.ReactNode;
}) {
  const [loading, setLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  useEffect(() => {
    let active = true;

    async function checkAuth() {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (!active) return;

        if (!session?.user) {
          setIsAuthenticated(false);
          return;
        }

        const authorized = await isAuthorizedAdmin(session.user.id);
        if (!authorized) {
          await supabase.auth.signOut();
          if (active) setIsAuthenticated(false);
          return;
        }

        if (active) setIsAuthenticated(true);
      } finally {
        if (active) setLoading(false);
      }
    }

    void checkAuth();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      if (!session?.user) {
        setIsAuthenticated(false);
        return;
      }

      void (async () => {
        const authorized = await isAuthorizedAdmin(session.user.id);
        if (!authorized) {
          await supabase.auth.signOut();
          if (active) setIsAuthenticated(false);
        } else if (active) {
          setIsAuthenticated(true);
        }
      })();
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center text-slate-500 text-xs font-medium">
        Verifying secure session...
      </div>
    );
  }

  return isAuthenticated ? <>{children}</> : <Navigate to="/login" replace />;
}
