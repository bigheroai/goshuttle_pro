import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from '@/lib/router';
import { Helmet } from '@/lib/helmet';
import Button from '../../components/ui/Button';
import Input from '../../components/ui/Input';
import Header from '../../components/ui/Header';
import { useAuth } from '../../contexts/AuthContext';
import { waitForAuthCallback, getRecoveryState, clearRecoveryState } from '../../lib/supabase';

/** Where each role lands after setting a new password. */
function homeForRole(role) {
  switch (role) {
    case 'admin':
    case 'super_admin':
    case 'superadmin':
      return '/admin-dashboard';
    case 'corporate_manager':
      return '/corporate-dashboard';
    case 'staff':
      return '/staff-dashboard';
    case 'driver':
      return '/driver-assignment-system';
    default:
      return '/customer-account';
  }
}

/**
 * Two modes: request a reset email, or (after following the emailed link,
 * which signs the person in) choose a new password.
 */
const ResetPassword = () => {
  const navigate = useNavigate();
  const { user, userProfile, loading, resetPassword, updatePassword } = useAuth();
  const [linkChecked, setLinkChecked] = useState(false);
  const [recoveryState, setRecoveryState] = useState(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Wait for any reset link in the URL to be processed before choosing a form.
  useEffect(() => {
    let cancelled = false;
    waitForAuthCallback().then(() => {
      if (cancelled) return;
      const state = getRecoveryState();
      setRecoveryState(state);
      if (state === 'expired') {
        setError('This reset link has expired or was already used. Enter your email to get a new one.');
        clearRecoveryState();
      }
      setLinkChecked(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const requestEmail = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    const { error: err } = await resetPassword(email);
    setBusy(false);
    if (err) setError(err?.message || String(err));
    else setMessage('If an account exists for that email, a reset link is on its way. It can take a few minutes to arrive, so check your spam folder too.');
  };

  const saveNewPassword = async (e) => {
    e.preventDefault();
    setError('');
    if (password.length < 8) return setError('Use at least 8 characters.');
    if (password !== confirm) return setError('Passwords do not match.');
    setBusy(true);
    const { error: err } = await updatePassword(password);
    setBusy(false);
    if (err) setError(err?.message || String(err));
    else {
      clearRecoveryState();
      setMessage('Password updated. Redirecting…');
      const role = userProfile?.role || user?.app_metadata?.role;
      setTimeout(() => navigate(homeForRole(role)), 1500);
    }
  };

  const checking = !linkChecked || (recoveryState === 'active' && loading);
  const showNewPasswordForm = recoveryState === 'active' && !!user;

  return (
    <>
      <Helmet>
        <title>Reset Password - GoShuttle Pro</title>
      </Helmet>
      <Header />
      <div className="min-h-screen bg-gray-50 flex flex-col justify-center py-12 pt-24 sm:px-6 lg:px-8">
        <div className="sm:mx-auto sm:w-full sm:max-w-md bg-white py-8 px-4 shadow sm:rounded-lg sm:px-10">
          {checking ? (
            <div className="flex flex-col items-center gap-3 py-8 text-gray-500" role="status">
              <span className="h-8 w-8 animate-spin rounded-full border-4 border-gray-200 border-t-primary" />
              <p className="text-sm">Checking your reset link…</p>
            </div>
          ) : (
            <>
              <h2 className="text-2xl font-bold text-gray-900 mb-2 text-center">
                {showNewPasswordForm ? 'Choose a new password' : 'Reset your password'}
              </h2>
              <p className="mb-6 text-center text-sm text-gray-500">
                {showNewPasswordForm
                  ? `Signed in as ${user?.email}. Pick a password with at least 8 characters.`
                  : "Enter your account email and we'll send you a link to set a new password."}
              </p>
              {message && <div className="mb-4 rounded-md bg-green-50 p-3 text-sm text-green-800">{message}</div>}
              {error && <div className="mb-4 rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</div>}
              {showNewPasswordForm ? (
                <form className="space-y-4" onSubmit={saveNewPassword}>
                  <Input label="New password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
                  <Input label="Confirm new password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
                  <Button type="submit" fullWidth loading={busy}>Save password</Button>
                </form>
              ) : (
                <form className="space-y-4" onSubmit={requestEmail}>
                  <Input label="Email address" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
                  <Button type="submit" fullWidth loading={busy}>Send reset link</Button>
                </form>
              )}
            </>
          )}
          <p className="mt-6 text-center text-sm">
            <Link to="/auth/login" className="text-primary">Back to sign in</Link>
          </p>
        </div>
      </div>
    </>
  );
};

export default ResetPassword;
