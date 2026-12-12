import { Navigate, Route, Routes } from 'react-router-dom';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import AnalysisDetail from './pages/AnalysisDetail.jsx';
import Demo from './pages/Demo.jsx';
import DemoAnalysis from './pages/DemoAnalysis.jsx';
import Landing from './pages/Landing.jsx';
import Login from './pages/Login.jsx';
import LoginCallback from './pages/LoginCallback.jsx';
import Overview from './pages/Overview.jsx';
import RepoDetail from './pages/RepoDetail.jsx';
import Repositories from './pages/Repositories.jsx';
import Settings from './pages/Settings.jsx';
import TwoFactorSetup from './pages/TwoFactorSetup.jsx';
import TwoFactorVerify from './pages/TwoFactorVerify.jsx';

const protect = (element) => <ProtectedRoute>{element}</ProtectedRoute>;

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/demo" element={<Demo />} />
      <Route path="/demo/analyses/:id" element={<DemoAnalysis />} />
      <Route path="/login" element={<Login />} />
      <Route path="/login/2fa" element={<TwoFactorVerify />} />
      <Route path="/setup-2fa" element={<TwoFactorSetup />} />
      <Route path="/auth/callback" element={<LoginCallback />} />
      <Route path="/dashboard" element={protect(<Overview />)} />
      <Route path="/repos" element={protect(<Repositories />)} />
      <Route path="/repos/:id" element={protect(<RepoDetail />)} />
      <Route path="/analyses/:id" element={protect(<AnalysisDetail />)} />
      <Route path="/settings" element={protect(<Settings />)} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
