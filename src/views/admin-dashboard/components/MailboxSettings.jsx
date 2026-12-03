import React, { useEffect, useState } from 'react';
import Icon from '../../../components/AppIcon';
import { supabase } from '../../../lib/supabase';

const PROVIDERS = {
  google: {
    label: 'Google Workspace / Gmail',
    host: 'smtp.gmail.com',
    ports: [465, 587],
    help: [
      'Username is your full address (e.g. bookings@goshuttle.ph).',
      'Password must be an App Password: turn on 2-Step Verification, then create one at myaccount.google.com/apppasswords.',
      'Port 465 (secure) is recommended; 587 also works.',
    ],
  },
  outlook: {
    label: 'Outlook / Microsoft 365',
    host: 'smtp.office365.com',
    ports: [587],
    help: [
      'Username is your full address.',
      'Use your password, or an App Password if the account has multi-factor sign-in.',
      'A Microsoft 365 admin may need to enable "Authenticated SMTP" for this mailbox.',
    ],
  },
  zoho: {
    label: 'Zoho Mail',
    host: 'smtp.zoho.com',
    ports: [465, 587],
    help: [
      'Username is your full address.',
      'If two-factor authentication is on, create an Application-Specific Password in Zoho account security.',
      'Accounts hosted in another region use that region\'s server, e.g. smtp.zoho.eu or smtppro.zoho.com.',
    ],
  },
  custom: {
    label: 'Other SMTP server',
    host: '',
    ports: [465, 587],
    help: ['Enter the SMTP server details from your email provider.'],
  },
};

const EMPTY = {
  enabled: true,
  provider: 'google',
  host: 'smtp.gmail.com',
  port: 465,
  username: '',
  password: '',
  from_name: 'GoShuttle Pro',
  from_email: '',
  reply_to: '',
};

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
  'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 focus:border-transparent bg-white';

/**
 * Admin panel for sending email through the business's own mailbox (SMTP).
 * The password is stored server-side and never sent back to the browser.
 */
export default function MailboxSettings({ onSaved }) {
  const [form, setForm] = useState(EMPTY);
  const [hasPassword, setHasPassword] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const [testTo, setTestTo] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  useEffect(() => {
    let active = true;
    api('/api/admin/email-settings')
      .then(({ settings }) => {
        if (!active || !settings) return;
        setForm({ ...EMPTY, ...settings, password: '' });
        setHasPassword(Boolean(settings.has_password));
      })
      .catch((err) => active && setMessage({ type: 'error', text: `Could not load mailbox settings: ${err.message}` }))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, []);

  const provider = PROVIDERS[form.provider] || PROVIDERS.custom;
  const set = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const pickProvider = (key) => {
    const p = PROVIDERS[key];
    setForm((prev) => ({
      ...prev,
      provider: key,
      host: key === 'custom' ? prev.host : p.host,
      port: p.ports.includes(Number(prev.port)) ? Number(prev.port) : p.ports[0],
    }));
    setTestResult(null);
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const { settings } = await api('/api/admin/email-settings', { method: 'PUT', body: JSON.stringify(form) });
      setHasPassword(Boolean(settings?.has_password));
      setForm((prev) => ({ ...prev, password: '' }));
      setMessage({ type: 'success', text: 'Mailbox settings saved. Emails now send from your own mailbox.' });
      onSaved?.(settings);
    } catch (err) {
      setMessage({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await api('/api/admin/email-settings/test', {
        method: 'POST',
        body: JSON.stringify({ to: testTo.trim(), settings: form }),
      });
      setTestResult({ success: true, ...result });
    } catch (err) {
      setTestResult({ success: false, error: err.message });
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return (
      <div className="border border-gray-200 rounded-lg p-4 text-sm text-gray-500 flex items-center gap-2">
        <Icon name="Loader2" size={14} className="animate-spin" /> Loading mailbox settings…
      </div>
    );
  }

  return (
    <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-5">
      <div className="flex items-start justify-between gap-4 mb-1">
        <h4 className="text-sm font-semibold text-emerald-900 flex items-center">
          <Icon name="Inbox" size={15} className="mr-1.5" />
          Send through your own mailbox
        </h4>
        <label className="flex items-center gap-2 text-xs font-medium text-emerald-900 cursor-pointer">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => set('enabled', e.target.checked)}
            className="h-4 w-4 text-emerald-600 border-gray-300 rounded focus:ring-emerald-500"
          />
          Sending enabled
        </label>
      </div>
      <p className="text-xs text-emerald-800 mb-4">
        Booking confirmations and notifications go out from your business email account over SMTP, so they land in
        customers&apos; inboxes from an address they recognise and appear in your Sent folder.
      </p>

      {message && (
        <div
          className={`mb-4 p-3 rounded-lg border text-sm ${
            message.type === 'success' ? 'bg-green-50 border-green-200 text-green-800' : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {message.text}
        </div>
      )}

      {/* Provider */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-4" role="radiogroup" aria-label="Email provider">
        {Object.entries(PROVIDERS).map(([key, p]) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={form.provider === key}
            onClick={() => pickProvider(key)}
            className={`px-3 py-2 rounded-lg border text-xs font-medium text-left transition-colors ${
              form.provider === key
                ? 'bg-white border-emerald-500 ring-2 ring-emerald-500 text-emerald-900'
                : 'bg-white/60 border-gray-200 text-gray-700 hover:border-emerald-300'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-gray-700 mb-1">SMTP host</label>
          <input
            className={field}
            value={form.host}
            onChange={(e) => set('host', e.target.value)}
            placeholder="smtp.example.com"
            readOnly={form.provider !== 'custom' && form.provider !== 'zoho'}
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">Port</label>
          {form.provider === 'custom' ? (
            <input
              className={field}
              type="number"
              value={form.port}
              onChange={(e) => set('port', e.target.value)}
              placeholder="587"
            />
          ) : (
            <select className={field} value={form.port} onChange={(e) => set('port', Number(e.target.value))}>
              {provider.ports.map((p) => (
                <option key={p} value={p}>
                  {p === 465 ? '465 (secure SSL/TLS)' : `${p} (STARTTLS)`}
                </option>
              ))}
            </select>
          )}
        </div>

        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">Username (full email address)</label>
          <input
            className={field}
            type="email"
            autoComplete="off"
            value={form.username}
            onChange={(e) => set('username', e.target.value)}
            placeholder="bookings@goshuttle.ph"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-gray-700 mb-1">
            {form.provider === 'google' ? 'App Password' : 'Password / App Password'}
          </label>
          <div className="relative">
            <input
              className={`${field} pr-10`}
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              value={form.password}
              onChange={(e) => set('password', e.target.value)}
              placeholder={hasPassword ? '•••••••• saved. Leave blank to keep it' : form.provider === 'google' ? 'abcd efgh ijkl mnop' : ''}
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute inset-y-0 right-0 px-3 text-gray-500 hover:text-gray-700"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              <Icon name={showPassword ? 'EyeOff' : 'Eye'} size={15} />
            </button>
          </div>
          <p className="text-xs text-gray-500 mt-1">Stored on the server only. It is never shown again after saving.</p>
        </div>

        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">Sender display name</label>
          <input className={field} value={form.from_name} onChange={(e) => set('from_name', e.target.value)} placeholder="GoShuttle Pro" />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">From address</label>
          <input
            className={field}
            type="email"
            value={form.from_email}
            onChange={(e) => set('from_email', e.target.value)}
            placeholder={form.username || 'Same as username'}
          />
          <p className="text-xs text-gray-500 mt-1">Leave blank to use the mailbox address. Aliases must be allowed by your provider.</p>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">Reply-to (optional)</label>
          <input
            className={field}
            type="email"
            value={form.reply_to}
            onChange={(e) => set('reply_to', e.target.value)}
            placeholder="support@goshuttle.ph"
          />
        </div>
      </div>

      <div className="mb-4 p-3 bg-white border border-emerald-100 rounded-lg">
        <p className="text-xs font-semibold text-gray-800 mb-1 flex items-center">
          <Icon name="Info" size={13} className="mr-1 text-emerald-600" />
          {provider.label} setup
        </p>
        <ul className="text-xs text-gray-600 space-y-0.5 list-disc pl-5">
          {provider.help.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>

      {/* Test */}
      <div className="flex flex-col md:flex-row md:items-end gap-3 pt-4 border-t border-emerald-200">
        <div className="flex-1">
          <label className="block text-xs font-medium text-gray-700 mb-1">Send a test email to</label>
          <input
            className={field}
            type="email"
            value={testTo}
            onChange={(e) => setTestTo(e.target.value)}
            placeholder="you@example.com"
          />
        </div>
        <button
          type="button"
          onClick={sendTest}
          disabled={testing || !testTo.trim()}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-white border border-emerald-600 text-emerald-700 text-sm font-medium rounded-lg hover:bg-emerald-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          <Icon name={testing ? 'Loader2' : 'Send'} size={14} className={testing ? 'animate-spin' : ''} />
          {testing ? 'Sending…' : 'Send test email'}
        </button>
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-emerald-600 text-white text-sm font-medium rounded-lg hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          <Icon name={saving ? 'Loader2' : 'Save'} size={14} className={saving ? 'animate-spin' : ''} />
          {saving ? 'Saving…' : 'Save mailbox'}
        </button>
      </div>
      <p className="text-xs text-gray-500 mt-2">The test uses the details in the form, so you can check them before saving.</p>

      {testResult && (
        <div
          className={`mt-3 p-3 rounded-lg border text-sm ${
            testResult.success ? 'bg-green-50 border-green-200 text-green-800' : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {testResult.success ? (
            <>
              <p className="font-semibold flex items-center gap-1">
                <Icon name="CheckCircle" size={14} /> Test email sent to {testTo.trim()}
              </p>
              <p className="text-xs mt-1">
                From {testResult.from}. Check the inbox (and spam folder). It also appears in your mailbox&apos;s Sent folder.
              </p>
            </>
          ) : (
            <>
              <p className="font-semibold flex items-center gap-1">
                <Icon name="AlertCircle" size={14} /> Test email failed
              </p>
              <p className="text-xs mt-1 break-words">{testResult.error}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
