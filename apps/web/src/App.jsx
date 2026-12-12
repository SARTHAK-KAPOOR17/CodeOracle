import { Navigate, Route, Routes } from 'react-router-dom';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import CookieNotice from './components/CookieNotice.jsx';
import LogoIntro from './components/LogoIntro.jsx';
import AcceptTerms from './pages/AcceptTerms.jsx';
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
import Accessibility from './pages/legal/Accessibility.jsx';
import AiDisclosure from './pages/legal/AiDisclosure.jsx';
import Cookies from './pages/legal/Cookies.jsx';
import Licenses from './pages/legal/Licenses.jsx';
import Privacy from './pages/legal/Privacy.jsx';
import Subprocessors from './pages/legal/Subprocessors.jsx';
import Terms from './pages/legal/Terms.jsx';
import ScrollToTop from './components/ScrollToTop.jsx';

const protect = (element) => <ProtectedRoute>{element}</ProtectedRoute>;

export default function App() {
  return (
    <>
      <ScrollToTop />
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
        <Route
          path="/settings"
          element={
            <ProtectedRoute allowWithoutTerms>
              <Settings />
            </ProtectedRoute>
          }
        />
        <Route path="/accept-terms" element={<AcceptTerms />} />
        <Route path="/legal" element={<Navigate to="/legal/privacy" replace />} />
        <Route path="/legal/privacy" element={<Privacy />} />
        <Route path="/legal/terms" element={<Terms />} />
        <Route path="/legal/cookies" element={<Cookies />} />
        <Route path="/legal/subprocessors" element={<Subprocessors />} />
        <Route path="/legal/ai" element={<AiDisclosure />} />
        <Route path="/legal/accessibility" element={<Accessibility />} />
        <Route path="/legal/licenses" element={<Licenses />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <CookieNotice />
      <LogoIntro />
    </>
  );
}
