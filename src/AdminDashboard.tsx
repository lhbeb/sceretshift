import { useEffect, useMemo, useState } from 'react';
import { LogOut, Search, FileText, Video, ChevronRight, X } from 'lucide-react';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { isAdminLoggedIn, setAdminLoggedIn } from './lib/adminSession';

type Application = {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  phone_number: string;
  address: string;
  city: string;
  state: string;
  status: string;
  verification_status: string;
  paper_folder: string | null;
  paper_front_path: string | null;
  paper_back_path: string | null;
  landscape_video_path: string | null;
  created_at: string;
  updated_at: string;
};

interface AdminDashboardProps {
  onBackToHome?: () => void;
}

const ADMIN_EMAIL = 'qliwa@qliwa.com';
const ADMIN_PASSWORD = 'Localserver!!2';
const STATUSES = ['all', 'pending', 'reviewing', 'approved', 'rejected'];

export default function AdminDashboard({ onBackToHome }: AdminDashboardProps) {
  const [isAuthenticated, setIsAuthenticated] = useState(() => isAdminLoggedIn());
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [applications, setApplications] = useState<Application[]>([]);
  const [selected, setSelected] = useState<Application | null>(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [isLoadingApplications, setIsLoadingApplications] = useState(false);
  const [actionError, setActionError] = useState('');
  const [note, setNote] = useState('');
  const [notes, setNotes] = useState<Array<{ id: string; note: string; created_at: string }>>([]);
  const [attachments, setAttachments] = useState<Array<{ label: string; url: string; isVideo: boolean }>>([]);

  useEffect(() => {
    document.title = 'KuickShift | Admin Portal';
  }, []);

  useEffect(() => {
    if (isAuthenticated) void loadApplications();
  }, [isAuthenticated]);

  const goHome = () => {
    if (onBackToHome) onBackToHome();
    else window.location.assign('/');
  };

  async function loadApplications() {
    if (!isSupabaseConfigured) {
      setActionError('Supabase is not configured. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
      return;
    }
    setIsLoadingApplications(true);
    setActionError('');
    const { data, error } = await supabase
      .from('job_applications')
      .select('id,first_name,last_name,email,phone_number,address,city,state,status,verification_status,paper_folder,paper_front_path,paper_back_path,landscape_video_path,created_at,updated_at')
      .order('created_at', { ascending: false });
    if (error) setActionError(error.message);
    else setApplications((data ?? []) as Application[]);
    setIsLoadingApplications(false);
  }

  function signIn(event: React.FormEvent) {
    event.preventDefault();
    setAuthError('');
    if (email.trim().toLowerCase() === ADMIN_EMAIL && password === ADMIN_PASSWORD) {
      setAdminLoggedIn(true);
      setIsAuthenticated(true);
      setPassword('');
    } else {
      setAuthError('Invalid email or password.');
    }
  }

  function signOut() {
    setAdminLoggedIn(false);
    setIsAuthenticated(false);
    setSelected(null);
    setApplications([]);
    setEmail('');
    setPassword('');
  }

  async function updateStatus(nextStatus: string) {
    if (!selected) return;
    setActionError('');
    const { error } = await supabase.from('job_applications').update({
      status: nextStatus,
      verification_status: nextStatus === 'pending' ? 'submitted' : nextStatus,
    }).eq('id', selected.id);
    if (error) {
      setActionError(error.message);
      return;
    }
    const updated = { ...selected, status: nextStatus, verification_status: nextStatus === 'pending' ? 'submitted' : nextStatus };
    setSelected(updated);
    setApplications((current) => current.map((application) => application.id === updated.id ? updated : application));
  }

  async function openApplication(application: Application) {
    setSelected(application);
    setNotes([]);
    setAttachments([]);
    setActionError('');
    const { data: noteData } = await supabase.from('admin_notes').select('id,note,created_at').eq('application_id', application.id).order('created_at', { ascending: false });
    setNotes(noteData ?? []);
    const candidates = [
      { label: 'Flyer front', path: application.paper_front_path, isVideo: false },
      { label: 'Flyer back', path: application.paper_back_path, isVideo: false },
      { label: 'Landscape video', path: application.landscape_video_path, isVideo: true },
    ].filter((item): item is { label: string; path: string; isVideo: boolean } => Boolean(item.path));
    if (candidates.length) {
      const { data, error } = await supabase.storage.from('documents').createSignedUrls(candidates.map((item) => item.path), 15 * 60);
      if (error) {
        setActionError('The application loaded, but its secure paper files could not be opened.');
      } else {
        const resolved = (data ?? [])
          .map((item, idx) => (item.signedUrl ? { label: candidates[idx].label, url: item.signedUrl, isVideo: candidates[idx].isVideo } : null))
          .filter((item): item is { label: string; url: string; isVideo: boolean } => Boolean(item));
        setAttachments(resolved);
      }
    }
  }

  async function addNote(event: React.FormEvent) {
    event.preventDefault();
    if (!selected || !note.trim()) return;
    setActionError('');
    const { data, error } = await supabase.from('admin_notes').insert({ application_id: selected.id, note: note.trim() }).select('id,note,created_at').single();
    if (error) setActionError(error.message);
    else if (data) {
      setNotes((current) => [data, ...current]);
      setNote('');
    }
  }

  const filteredApplications = useMemo(() => applications.filter((application) => {
    const haystack = `${application.first_name} ${application.last_name} ${application.email ?? ''} ${application.city} ${application.state}`.toLowerCase();
    return (status === 'all' || application.status === status) && haystack.includes(query.toLowerCase());
  }), [applications, query, status]);

  if (!isAuthenticated) {
    return (
      <main className="admin-shell flex items-center justify-center p-4">
        <form className="admin-login" onSubmit={signIn}>
          <button type="button" className="kuickshift-wordmark text-left" onClick={goHome} aria-label="Go to KuickShift home page">
            <img src="/logo.svg" alt="KuickShift" className="kuickshift-logo" />
          </button>
          <p className="admin-kicker">Operations portal</p>
          <h1>Review applications</h1>
          <p className="admin-muted">Sign in to the KuickShift operations portal.</p>
          <label>
            Email
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required autoComplete="email" />
          </label>
          <label>
            Password
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required autoComplete="current-password" />
          </label>
          {authError && <p className="form-error" role="alert">{authError}</p>}
          <button className="admin-primary" type="submit">Sign in</button>
        </form>
      </main>
    );
  }

  return (
    <main className="admin-shell">
      <header className="admin-header">
        <div>
          <button type="button" className="kuickshift-wordmark" onClick={goHome} aria-label="Go to KuickShift home page">
            <img src="/logo.svg" alt="KuickShift" className="kuickshift-logo" />
          </button>
          <span className="admin-kicker">Operations portal</span>
        </div>
        <button className="admin-logout" onClick={signOut}>
          <LogOut size={16} /> Sign out
        </button>
      </header>
      <section className="admin-content">
        <div className="admin-title-row">
          <div>
            <p className="admin-kicker">Applicant pipeline</p>
            <h1>Job applications</h1>
          </div>
          <button className="admin-refresh" onClick={loadApplications}>Refresh</button>
        </div>
        <div className="admin-toolbar">
          <label className="admin-search">
            <Search size={18} />
            <input placeholder="Search applicants…" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            {STATUSES.map((item) => <option key={item} value={item}>{item === 'all' ? 'All statuses' : item}</option>)}
          </select>
        </div>
        {actionError && <p className="form-error" role="alert">{actionError}</p>}
        <div className="admin-layout">
          <section className="application-list">
            {isLoadingApplications ? (
              <p className="admin-muted">Loading applications…</p>
            ) : filteredApplications.length ? (
              filteredApplications.map((application) => (
                <button
                  className={`application-row ${selected?.id === application.id ? 'is-selected' : ''}`}
                  key={application.id}
                  onClick={() => openApplication(application)}
                >
                  <span>
                    <strong>{application.first_name} {application.last_name}</strong>
                    <small>{application.email || application.phone_number}</small>
                  </span>
                  <span className={`status status-${application.status}`}>{application.status}</span>
                  <ChevronRight size={18} />
                </button>
              ))
            ) : (
              <p className="admin-empty">No applications match this filter.</p>
            )}
          </section>
          {selected && (
            <aside className="application-detail">
              <button className="detail-close" onClick={() => setSelected(null)} aria-label="Close"><X size={18} /></button>
              <p className="admin-kicker">Application detail</p>
              <h2>{selected.first_name} {selected.last_name}</h2>
              <p className="admin-muted">{selected.email || 'No email provided'} · {selected.phone_number}</p>
              <dl className="detail-grid">
                <dt>Address</dt>
                <dd>{selected.address}, {selected.city}, {selected.state}</dd>
                <dt>Progress</dt>
                <dd>
                  {selected.landscape_video_path
                    ? 'Completed (Details + Photos + Video)'
                    : selected.paper_front_path || selected.paper_back_path
                      ? 'Step 2 saved (Details + Photos)'
                      : 'Step 1 saved (Details only)'}
                </dd>
                <dt>Submitted</dt>
                <dd>{new Date(selected.created_at).toLocaleString()}</dd>
                <dt>Status</dt>
                <dd>
                  <select value={selected.status} onChange={(event) => updateStatus(event.target.value)}>
                    {STATUSES.filter((item) => item !== 'all').map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </dd>
              </dl>
              <div className="document-links">
                <strong>Application attachments</strong>
                {attachments.length ? (
                  attachments.map((item) => (
                    <a href={item.url} target="_blank" rel="noreferrer" key={item.url}>
                      {item.isVideo ? <Video size={16} /> : <FileText size={16} />} {item.label}
                    </a>
                  ))
                ) : (
                  <span className="admin-muted">No attachments uploaded yet.</span>
                )}
              </div>
              <form className="note-form" onSubmit={addNote}>
                <textarea placeholder="Add an internal note…" value={note} onChange={(event) => setNote(event.target.value)} />
                <button className="admin-primary" type="submit">Save note</button>
              </form>
              <div className="notes-list">
                {notes.map((item) => (
                  <article key={item.id}>
                    <p>{item.note}</p>
                    <small>{new Date(item.created_at).toLocaleString()}</small>
                  </article>
                ))}
              </div>
            </aside>
          )}
        </div>
      </section>
    </main>
  );
}
