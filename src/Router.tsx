import { createBrowserRouter } from "react-router-dom";
import Layout from "./Layout";
import Home from "./Home";
import Programs from "./Pages/Programs";
import ApplicationGuide from "./Pages/Applicationguide";
import Requirements from "./Pages/Requirements";
import Application from "./Pages/Application";
import TrackerPage from "./Components/TrackerPage";
import AdminDashboard from "./Pages/AdminDashboard";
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
      { path: "Programs", element: <Programs /> },
      { path: "ApplicationGuide", element: <ApplicationGuide /> },
      { path: "Requirements", element: <Requirements /> },
      { path: "Application", element: <Application /> },
      { path: "tracker", element: <TrackerPage /> },
      { path: "admin", element: <AdminDashboard /> },
      { path: "dashboard", element: <StudentDashboard /> },
      { path: "help", element: <HelpCenter /> },
      { path: "privacy", element: <PrivacyPolicy /> },
      { path: "visit-campus", element: <VisitCampus /> },
    ],
  },
]);
