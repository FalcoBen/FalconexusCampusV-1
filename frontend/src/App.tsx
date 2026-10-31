import { createBrowserRouter, RouterProvider, Outlet } from 'react-router-dom';
import { DashboardLayout } from './layouts/DashboardLayout';
import { MyDashboard } from './Pages/platform/dashboardPage/dashboard';
import { MySchedule } from './Pages/platform/schedulePage/schedule';
import { MySettings } from './Pages/platform/settingsPage/settings';
import { MyAiRoadmap } from './Pages/study/aiRoadmapPage/AIRoadmap';
import { NoteTakerPage } from './Pages/study/notesPage/NoteTaker';
import { MySOCFail2ban } from './Pages/unassigned/socFail2banPage/SOC_and_Fail2ban';
import { MyAccess } from './Pages/unassigned/accessPage/Access';
import { MyProfileFriends } from './Pages/unassigned/profileFriendsPage/Profile_Friends';
import { MyHelpAndDocumentation } from './Pages/unassigned/helpDocumentationPage/help_documentation';
import { MyNotFound } from './Pages/unassigned/notfoundPage/Notfound';
import { LiveStudyRooms } from './Pages/chat/liveStudyRoomsPage/LiveStudyRoom.jsx';
import AuthPage from './Pages/auth/AuthPage';
import ProtectedRoute from './Pages/auth/components/ProtectedRoute';
import { AuthProvider } from './context/auth/AuthContext';

const router = createBrowserRouter([
  {
    element: (
      <AuthProvider>
        <Outlet />
      </AuthProvider>
    ),
    children: [
      { path: '/auth', element: <AuthPage /> },
      {
        element: <ProtectedRoute />, // commented so you can access to the dashboard 
        children: [
          {
            element: <DashboardLayout />,
            children: [
              { path: '/', element: <MyDashboard /> },
              { path: '/schedule', element: <MySchedule /> },
              { path: '/settings', element: <MySettings /> },

              { path: '/ai-roadmap', element: <MyAiRoadmap /> },
              { path: '/notes', element: <NoteTakerPage /> },
              { path: '/help-and-documentation', element: <MyHelpAndDocumentation /> },
              { path: '/Live-Study-Rooms', element: <LiveStudyRooms /> },
              { path: '/live-study-rooms', element: <LiveStudyRooms /> }, // causing a problem in my ui css i dont know why i will leave it commented for now
              { path: '/SOC-Fail2ban', element: <MySOCFail2ban /> },
              { path: '/soc-fail2ban', element: <MySOCFail2ban /> },
              { path: '/Access', element: <MyAccess /> },
              { path: '/access', element: <MyAccess /> },
              { path: '/Profile-Friends', element: <MyProfileFriends /> },
              { path: '/profile-friends', element: <MyProfileFriends /> },
            ],
          },
        ],
      },
    ],
  },
  {
    path: '*',
    element: <MyNotFound />,
  },
]);

function App() {
  return <RouterProvider router={router} />;
}

export default App;
