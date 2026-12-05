import React, { useEffect, useState } from 'react';
import Icon from '../../../components/AppIcon';
import { supabase } from '../../../lib/supabase';

const field =
  'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-600 focus:border-transparent bg-white';

const MIN_PASSWORD = 8;

async function saveCredentials(payload) {
  const { data } = await supabase?.auth?.getSession();
  const token = data?.session?.access_token;
  const res = await fetch('/api/admin/account-credentials', {
    method: 'PUT',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body?.success === false) throw new Error(body?.error || `Request failed (${res.status})`);
  return body;
}

function PasswordInput({ id, value, onChange, autoComplete, placeholder }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        type={show ? 'text' : 'password'}
        className={`${field} pr-10`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        placeholder={placeholder}
      />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        className="absolute inset-y-0 right-0 px-3 text-gray-400 hover:text-gray-600"
        aria-label={show ? 'Hide password' : 'Show password'}
      >
        <Icon name={show ? 'EyeOff' : 'Eye'} size={16} />
      </button>
    </div>
  );
}

/**
 * Changes an account's display name, sign-in email and password.
 * `isSelf` asks for the current password; otherwise a Super Admin is editing
 * someone else and no current password is needed.
 */
const AccountCredentialsForm = ({ account, isSelf, onSaved, onCancel }) => {
  const [fullName, setFullName] = useState(account?.full_name || '');
  const [email, setEmail] = useState(account?.email || '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [current, setCurrent] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    setFullName(account?.full_name || '');
    setEmail(account?.email || '');
  }, [account?.id, account?.full_name, account?.email]);

  const emailChanged = email.trim().toLowerCase() !== String(account?.email || '').toLowerCase();
  const nameChanged = fullName.trim() !== String(account?.full_name || '');
  const loginChanged = emailChanged || password.length > 0;
  const dirty = loginChanged || nameChanged;

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (!fullName.trim()) return setError('Enter a name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError('Enter a valid email address.');
    if (password && password.length < MIN_PASSWORD) return setError(`The new password must be at least ${MIN_PASSWORD} characters.`);
    if (password !== confirm) return setError('The new passwords do not match.');
    if (isSelf && loginChanged && !current) return setError('Enter your current password to confirm the change.');

    setSaving(true);
    try {
      const result = await saveCredentials({
        ...(isSelf ? {} : { user_id: account?.id }),
        ...(nameChanged ? { full_name: fullName.trim() } : {}),
        ...(emailChanged ? { email: email.trim() } : {}),
        ...(password ? { password } : {}),
        ...(isSelf && loginChanged ? { current_password: current } : {}),
      });
      setPassword('');
      setConfirm('');
      setCurrent('');
      const parts = [nameChanged && 'name', emailChanged && 'email', password && 'password'].filter(Boolean);
      setSuccess(
        `Saved: ${parts.join(', ')}.` +
          (emailChanged ? ` Sign in with ${email.trim().toLowerCase()} from now on.` : ''),
      );
      onSaved?.(result?.profile);
    } catch (err) {
      setError(err?.message || 'Could not save the changes.');
    } finally {
      setSaving(false);
    }
  };

  const idp = isSelf ? 'self' : `user-${account?.id}`;

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor={`${idp}-name`} className="block text-sm font-medium text-gray-700 mb-1">Name</label>
          <input id={`${idp}-name`} className={field} value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" />
        </div>
        <div>
          <label htmlFor={`${idp}-email`} className="block text-sm font-medium text-gray-700 mb-1">Sign-in email</label>
          <input
            id={`${idp}-email`}
            type="email"
            className={field}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete={isSelf ? 'email' : 'off'}
          />
        </div>
        <div>
          <label htmlFor={`${idp}-password`} className="block text-sm font-medium text-gray-700 mb-1">New password</label>
          <PasswordInput
            id={`${idp}-password`}
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            placeholder="Leave blank to keep the current one"
          />
        </div>
        <div>
          <label htmlFor={`${idp}-confirm`} className="block text-sm font-medium text-gray-700 mb-1">Confirm new password</label>
          <PasswordInput id={`${idp}-confirm`} value={confirm} onChange={setConfirm} autoComplete="new-password" />
        </div>
      </div>

      {isSelf && loginChanged && (
        <div className="sm:max-w-[calc(50%-0.5rem)]">
          <label htmlFor={`${idp}-current`} className="block text-sm font-medium text-gray-700 mb-1">Current password</label>
          <PasswordInput id={`${idp}-current`} value={current} onChange={setCurrent} autoComplete="current-password" />
          <p className="text-xs text-gray-500 mt-1">Needed to change your sign-in email or password.</p>
        </div>
      )}

      {emailChanged && (
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          The new email takes effect immediately, with no confirmation email. Make sure it is typed correctly.
        </p>
      )}

      {error && (
        <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 flex items-start gap-2">
          <Icon name="AlertCircle" size={16} className="mt-0.5 flex-shrink-0" />
          {error}
        </p>
      )}
      {success && (
        <p className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg px-3 py-2 flex items-start gap-2">
          <Icon name="CheckCircle" size={16} className="mt-0.5 flex-shrink-0" />
          {success}
        </p>
      )}

      <div className="flex items-center justify-end gap-2">
        {onCancel && (
          <button type="button" onClick={onCancel} className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50">
            Close
          </button>
        )}
        <button
          type="submit"
          disabled={!dirty || saving}
          className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    </form>
  );
};

export default AccountCredentialsForm;
