import React, { useEffect, useState } from 'react';
import Icon from '../../../components/AppIcon';
import { supabase } from '../../../lib/supabase';

async function api(path, options = {}) {
  const { data } = await supabase?.auth?.getSession();
  const token = data?.session?.access_token;
  const res = await fetch(path, {
    ...options,
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body?.success === false) throw new Error(body?.error || `Request failed (${res.status})`);
  return body;
}

const field =
  'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-600 focus:border-transparent bg-white';

const PAGES = { customer: 'Customer sign-in page', admin: 'Admin sign-in page' };

const newAccount = () => ({
  id: `login-${Date.now().toString(36)}`,
  page: 'customer',
  label: '',
  description: '',
  email: '',
  password: '',
});

/**
 * Admin / Super Admin panel for the "Demo Credentials" quick logins on the
 * customer and admin sign-in pages: show or hide them, and edit each card.
 */
export default function DemoLoginSettings() {
  const [enabled, setEnabled] = useState(true);
  const [accounts, setAccounts] = useState([]);
  const [shown, setShown] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState(null);

  useEffect(() => {
    let active = true;
    api('/api/admin/demo-logins')
      .then(({ settings }) => {
        if (!active || !settings) return;
        setEnabled(settings.enabled !== false);
        setAccounts(settings.accounts || []);
      })
      .catch((err) => active && setMessage({ type: 'error', text: `Could not load demo logins: ${err.message}` }))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, []);

  const touch = () => {
    setDirty(true);
    setMessage(null);
  };
  const update = (index, key, value) => {
    setAccounts((prev) => prev.map((a, i) => (i === index ? { ...a, [key]: value } : a)));
    touch();
  };
  const remove = (index) => {
    setAccounts((prev) => prev.filter((_, i) => i !== index));
    touch();
  };
  const add = () => {
    setAccounts((prev) => [...prev, newAccount()]);
    touch();
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const { settings } = await api('/api/admin/demo-logins', {
        method: 'PUT',
        body: JSON.stringify({ enabled, accounts }),
      });
      setEnabled(settings.enabled);
      setAccounts(settings.accounts);
      setDirty(false);
      setMessage({
        type: 'success',
        text: settings.enabled
          ? 'Saved. The quick logins are shown on the sign-in pages.'
          : 'Saved. Demo mode is off, so no quick logins are shown on the sign-in pages.',
      });
    } catch (err) {
      setMessage({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <section className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 flex items-center gap-2 text-sm text-gray-500">
        <Icon name="Loader2" size={16} className="animate-spin" /> Loading demo logins…
      </section>
    );
  }

  return (
    <div className="space-y-5">
      <section className="bg-white rounded-xl border border-gray-200 shadow-sm px-5 sm:px-6 py-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-gray-900">Show demo credentials</h3>
            <p className="text-sm text-gray-500 mt-0.5">
              When on, visitors see "Demo Credentials" cards on the sign-in pages and can click one to fill in the email and password.
              Turn this off on a live site.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="Show demo credentials"
            onClick={() => {
              setEnabled(!enabled);
              touch();
            }}
            className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/40 ${
              enabled ? 'bg-primary' : 'bg-gray-300'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                enabled ? 'translate-x-5' : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>
        <p className={`mt-3 inline-flex items-center gap-1.5 text-xs font-medium px-2 py-1 rounded-md ${enabled ? 'bg-amber-50 text-amber-700' : 'bg-gray-100 text-gray-600'}`}>
          <Icon name={enabled ? 'Eye' : 'EyeOff'} size={12} />
          {enabled ? 'Visible to anyone who opens a sign-in page' : 'Hidden from the sign-in pages'}
        </p>
      </section>

      <section className="bg-white rounded-xl border border-gray-200 shadow-sm">
        <header className="flex items-start justify-between gap-4 px-5 sm:px-6 pt-5">
          <div>
            <h3 className="text-sm font-semibold text-gray-900">Quick logins</h3>
            <p className="text-sm text-gray-500 mt-0.5">
              The email and password each card fills in. Changing them here does not change the account's real password, so keep them matching the account.
            </p>
          </div>
          <button
            type="button"
            onClick={add}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border border-gray-300 text-gray-700 hover:bg-gray-50 flex-shrink-0"
          >
            <Icon name="Plus" size={14} /> Add
          </button>
        </header>
        <div className="px-5 sm:px-6 py-5 space-y-4">
          {accounts.length === 0 && <p className="text-sm text-gray-500">No quick logins. Add one to show it on a sign-in page.</p>}
          {accounts.map((a, i) => (
            <div key={a.id || i} className="rounded-lg border border-gray-200 p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <select
                  aria-label="Sign-in page"
                  className={`${field} sm:w-64`}
                  value={a.page}
                  onChange={(e) => update(i, 'page', e.target.value)}
                >
                  {Object.entries(PAGES).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => remove(i)}
                  className="inline-flex items-center gap-1 text-sm text-red-600 hover:text-red-700"
                  aria-label={`Remove ${a.label || 'quick login'}`}
                >
                  <Icon name="Trash2" size={14} /> Remove
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="block text-xs font-medium text-gray-700 mb-1">Name</span>
                  <input className={field} value={a.label} placeholder="Customer" onChange={(e) => update(i, 'label', e.target.value)} />
                </label>
                <label className="block">
                  <span className="block text-xs font-medium text-gray-700 mb-1">Description</span>
                  <input className={field} value={a.description} placeholder="Regular user access" onChange={(e) => update(i, 'description', e.target.value)} />
                </label>
                <label className="block">
                  <span className="block text-xs font-medium text-gray-700 mb-1">Email</span>
                  <input type="email" className={field} value={a.email} autoComplete="off" onChange={(e) => update(i, 'email', e.target.value)} />
                </label>
                <label className="block">
                  <span className="block text-xs font-medium text-gray-700 mb-1">Password</span>
                  <div className="relative">
                    <input
                      type={shown[i] ? 'text' : 'password'}
                      className={`${field} pr-10`}
                      value={a.password}
                      autoComplete="new-password"
                      onChange={(e) => update(i, 'password', e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => setShown((s) => ({ ...s, [i]: !s[i] }))}
                      className="absolute inset-y-0 right-0 px-3 text-gray-400 hover:text-gray-600"
                      aria-label={shown[i] ? 'Hide password' : 'Show password'}
                    >
                      <Icon name={shown[i] ? 'EyeOff' : 'Eye'} size={16} />
                    </button>
                  </div>
                </label>
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={saving || !dirty}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-primary text-white hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Icon name={saving ? 'Loader2' : 'Save'} size={16} className={saving ? 'animate-spin' : ''} />
          {saving ? 'Saving…' : 'Save demo logins'}
        </button>
        {message && (
          <p className={`text-sm flex items-center gap-1.5 ${message.type === 'error' ? 'text-red-600' : 'text-emerald-600'}`}>
            <Icon name={message.type === 'error' ? 'AlertCircle' : 'CheckCircle2'} size={14} /> {message.text}
          </p>
        )}
      </div>
    </div>
  );
}
