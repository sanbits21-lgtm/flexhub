import { createContext, useContext, useState, useEffect } from 'react';
import { authAPI, refreshAccessToken } from '../services/api';
import { setToken } from '../services/authToken';
import { useBrand } from './BrandContext';

const AuthContext = createContext(null);

// A harmless flag (not a credential) so the public landing page at "/" can send someone who is already signed in straight to their dashboard
// without calling the server. The real session is still the httpOnly refresh cookie.
const rememberSignedIn = (yes) => {
  try { if (yes) localStorage.setItem('fitzy_signed_in', '1'); else localStorage.removeItem('fitzy_signed_in'); } catch { /* storage unavailable */ }
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  // Resolved per-tenant feature flags (backend/utils/features.js resolveFeatures) for
  // tenant-scoped roles; undefined for super-admin/platform-admin, who are never gated —
  // useFeature() treats "absent" as always-on, matching the backend.
  const [features, setFeatures] = useState(undefined);
  const [loading, setLoading] = useState(true);
  const [subscription, setSubscription] = useState(undefined);
  const { brand: hostBrand, setBrand } = useBrand();

  useEffect(() => {
    try { localStorage.removeItem('token'); } catch { /* storage unavailable */ } // the long-lived token of older versions
    // The access token lives only in memory, so a page load starts by renewing it from the refresh
    // cookie. No cookie (never signed in, or signed out) simply means "not logged in".
    // The member app (/member...) signs members in itself and never has a staff session: do not ask for one on every load.
    if (/^\/member(\/|$)/.test(window.location.pathname)) { setLoading(false); return; }
    refreshAccessToken()
      .then(() => authAPI.me())
      .then((res) => { setUser(res.data.user); setFeatures(res.data.features); setSubscription(res.data.subscription); if (res.data.brand) setBrand(res.data.brand); rememberSignedIn(true); })
      .catch(() => { setToken(null); rememberSignedIn(false); })
      .finally(() => setLoading(false));
  }, []);

  // A platform admin can switch a feature on or off while someone is signed in. Look again whenever the tab comes back into view (at most
  // every 30 seconds), so the change shows up without signing out and in. The server enforces the switch on every request regardless.
  useEffect(() => {
    if (!user) return undefined;
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 30000) return;
      last = Date.now();
      authAPI.me().then((res) => { setFeatures(res.data.features); if (res.data.subscription) setSubscription(res.data.subscription); }).catch(() => {});
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => { document.removeEventListener('visibilitychange', refresh); window.removeEventListener('focus', refresh); };
  }, [user]);

  const login = async (email, password) => {
    const res = await authAPI.login(email, password);
    setToken(res.data.token);
    setUser(res.data.user);
    setFeatures(res.data.features);
    setSubscription(res.data.subscription);
    if (res.data.brand) setBrand(res.data.brand);
    rememberSignedIn(true);
    return res.data.user;
  };

  // After something about yourself changes (your picture), without signing in again.
  const updateUser = (patch) => setUser((u) => (u ? { ...u, ...patch } : u));

  const logout = () => {
    authAPI.logout().catch(() => {}); // ends this login on the server and clears the cookie
    setToken(null);
    rememberSignedIn(false);
    setUser(null);
    setFeatures(undefined);
    setSubscription(undefined);
    if (!hostBrand) setBrand(null); // main address: back to the FitzyClub look
  };

  return (
    <AuthContext.Provider value={{ user, features, subscription, loading, login, logout, updateUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
