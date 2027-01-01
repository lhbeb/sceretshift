export const ADMIN_SESSION_KEY = 'kuickshift-admin-authenticated';

export function isAdminLoggedIn(): boolean {
  try {
    return window.localStorage.getItem(ADMIN_SESSION_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setAdminLoggedIn(authenticated: boolean): void {
  try {
    if (authenticated) {
      window.localStorage.setItem(ADMIN_SESSION_KEY, 'true');
    } else {
      window.localStorage.removeItem(ADMIN_SESSION_KEY);
    }
    // Also clean up any legacy sessionStorage flag
    window.sessionStorage.removeItem(ADMIN_SESSION_KEY);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}
