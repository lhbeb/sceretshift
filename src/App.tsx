import { useCallback, useEffect, useState } from 'react';
import ApplicationForm from './ApplicationForm';
import AdminDashboard from './AdminDashboard';
import './App.css';

function normalizePath(pathname: string) {
  return pathname.replace(/\/+$/, '') || '/';
}

function App() {
  const [pathname, setPathname] = useState(() => normalizePath(window.location.pathname));

  useEffect(() => {
    const handlePopState = () => {
      setPathname(normalizePath(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((nextPath: string) => {
    const normalized = normalizePath(nextPath);
    if (normalized !== pathname) {
      window.history.pushState({}, '', normalized);
      setPathname(normalized);
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [pathname]);

  useEffect(() => {
    if (pathname === '/') {
      document.title = 'KuickShift | Transportation Solutions';
    }
  }, [pathname]);

  if (pathname === '/apply' || pathname.startsWith('/apply/')) {
    return <ApplicationForm onBackToHome={() => navigate('/')} />;
  }

  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    return <AdminDashboard onBackToHome={() => navigate('/')} />;
  }

  const applicationUrl = import.meta.env.VITE_APPLICATION_URL || '/apply';
  const landingUrl = `/landing-page/index.html?applicationUrl=${encodeURIComponent(applicationUrl)}`;

  return (
    <main className="landing-shell">
      <iframe className="landing-frame" src={landingUrl} title="KuickShift landing page" />
    </main>
  );
}

export default App;
