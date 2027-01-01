import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router';
import { useAuth } from './auth.tsx';
import { Layout } from './components/Layout.tsx';
import { Loading, Notice, PageHeader } from './components/ui.tsx';
import { useI18n } from './i18n/index.tsx';
import { AuditPage } from './pages/AuditPage.tsx';
import { LoginPage, SetupPage } from './pages/AuthPages.tsx';
import { DeadlinesPage } from './pages/DeadlinesPage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { ImportActionsPage } from './pages/ImportActionsPage.tsx';
import { ProjectEditPage } from './pages/ProjectEditPage.tsx';
import { ProjectPage } from './pages/ProjectPage.tsx';
import { ProjectsPage } from './pages/ProjectsPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { UsersPage } from './pages/UsersPage.tsx';

function NotFound() {
  const { t } = useI18n();
  return (
    <>
      <PageHeader title={t('notFound.title')} subtitle={t('notFound.text')} />
      <Link to="/" className="button">
        {t('nav.home')}
      </Link>
    </>
  );
}

function Unreachable() {
  const { t } = useI18n();
  const { refresh } = useAuth();
  return (
    <main className="main">
      <Notice kind="error">{t('common.networkError')}</Notice>
      <button type="button" className="button" onClick={() => void refresh()}>
        {t('common.retry')}
      </button>
    </main>
  );
}

export function AppRoutes() {
  const { status, user, failed, isAdmin } = useAuth();
  if (!status) return failed ? <Unreachable /> : <Loading />;
  if (status.setupRequired) return <SetupPage />;
  if (!user) return <LoginPage />;
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="/projects/new" element={user.role === 'employee' ? <Navigate to="/projects" replace /> : <ProjectEditPage />} />
        <Route path="/projects/import" element={user.role === 'employee' ? <Navigate to="/projects" replace /> : <ImportActionsPage />} />
        <Route path="/projects/:id" element={<ProjectPage />} />
        <Route path="/projects/:id/edit" element={<ProjectEditPage />} />
        <Route path="/deadlines" element={<DeadlinesPage />} />
        <Route path="/users" element={isAdmin ? <UsersPage /> : <Navigate to="/" replace />} />
        <Route path="/audit" element={isAdmin ? <AuditPage /> : <Navigate to="/" replace />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Layout>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
