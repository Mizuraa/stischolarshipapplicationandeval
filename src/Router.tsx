import { createBrowserRouter } from "react-router-dom";
import Layout from "./Layout";
import Home from "./Home";
import Programs from "./Pages/Programs";
import ApplicationGuide from "./Pages/Applicationguide";
import Requirements from "./Pages/Requirements";
import Application from "./Pages/Application";
import TrackerPage from "./Components/TrackerPage";
import AdminDashboard from "./Pages/AdminDashboard";
import ProtectedRoute from "./Components/ProtectedRoute";
import Login from "./Pages/Login";
import HelpCenter from "./Pages/HelpCenter";
import PrivacyPolicy from "./Pages/PrivacyPolicy";
import VisitCampus from "./Pages/VisitCampus";
import StudentDashboard from "./Pages/StudentDashboard";

export const router = createBrowserRouter([
  {
    path: "/",
    element: <Layout />,
    children: [
      { index: true, element: <Home /> },
      { path: "programs", element: <Programs /> },
      { path: "applicationguide", element: <ApplicationGuide /> },
      { path: "requirements", element: <Requirements /> },
      { path: "application", element: <Application /> },
      { path: "tracker", element: <TrackerPage /> },
      { path: "login", element: <Login /> },
      {
        path: "admin",
        element: (
          <ProtectedRoute>
            <AdminDashboard />
          </ProtectedRoute>
        ),
      },
      { path: "dashboard", element: <StudentDashboard /> },
      { path: "help", element: <HelpCenter /> },
      { path: "privacy", element: <PrivacyPolicy /> },
      { path: "visit-campus", element: <VisitCampus /> },
      { path: "*", element: <Home /> },
    ],
  },
]);
