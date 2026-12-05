import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Icon from '../../../components/AppIcon';
import ImageUpload from '../../../components/ImageUpload';
import { supabase } from '../../../lib/supabase';
import { useAuth } from '../../../contexts/AuthContext';
import { useAppSettings } from '../../../hooks/useAppSettings';
import MailboxSettings from './MailboxSettings';
import DemoLoginSettings from './DemoLoginSettings';
import AccountCredentialsForm from './AccountCredentialsForm';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const SECTIONS = [
  { id: 'general', label: 'General', icon: 'Building2', description: 'Company name and contact details.' },
  { id: 'branding', label: 'Branding', icon: 'Palette', description: 'Logos and the browser tab icon. Uploads save immediately.' },
  { id: 'seo', label: 'SEO & sharing', icon: 'Search', description: 'How the site appears in search results and when shared on social media.' },
  { id: 'email', label: 'Email delivery', icon: 'Mail', description: 'The mailbox that sends booking confirmations and notifications.' },
  { id: 'notifications', label: 'Notifications', icon: 'Bell', description: 'Which booking events email your team, and who receives them.' },
  { id: 'my-account', label: 'My account', icon: 'UserCog', description: 'Change your own name, sign-in email and password.' },
  { id: 'demo-logins', label: 'Demo logins', icon: 'KeyRound', description: 'Show or hide the demo quick-login cards on the sign-in pages, and edit their emails and passwords.' },
];

const EVENTS = [
  { key: 'new_booking', label: 'New booking', hint: 'A customer or guest submits a booking' },
  { key: 'booking_confirmed', label: 'Booking confirmed', hint: 'A booking is approved or confirmed' },
  { key: 'booking_cancelled', label: 'Booking cancelled', hint: 'A booking is cancelled' },
  { key: 'payment_received', label: 'Payment received', hint: 'A payment is recorded for a booking' },
  { key: 'driver_signup', label: 'Driver / partner sign-up', hint: 'A new driver or fleet partner applies' },
];

const BRAND_IMAGES = [
  { key: 'branding_logo', title: 'Main logo', hint: 'Site header and emails. PNG or WebP with a transparent background, about 200×60 px.', folder: 'logo' },
  { key: 'mobile_logo', title: 'Mobile logo', hint: 'Compact version for small screens, up to 150 px wide.', folder: 'mobile' },
  { key: 'favicon_logo', title: 'Favicon', hint: 'Browser tab icon. Square PNG, 32×32 or 64×64 px.', folder: 'favicon' },
];

const IMAGE_ALT = {
  branding_logo: 'Company logo',
  mobile_logo: 'Company logo for mobile',
  favicon_logo: 'Website favicon',
  og_image: 'Social sharing image',
};

// Only formats the file server displays inline (SVG/ICO are served as downloads).
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const EMAIL_RE = /^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/;

const inputClass =
  'w-full h-10 px-3 rounded-lg border border-gray-300 bg-white text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-600/25 focus:border-primary transition-colors';
const textareaClass = inputClass.replace('h-10', 'min-h-[88px] py-2');

const splitEmails = (value) =>
  String(value || '')
    .split(/[,\s;]+/)
    .map((e) => e.trim())
    .filter(Boolean);

// ---------------------------------------------------------------------------
// Loading / saving helpers
// ---------------------------------------------------------------------------

function notificationsFromConfig(cfg = {}) {
  const roles = cfg.role_recipients || {};
  const adminTriggers = roles.admin?.triggers || {};
  const superTriggers = roles.superadmin?.triggers || {};
  const legacy = cfg.notification_triggers || {};
  const adminEmails =
    (Array.isArray(cfg.admin_emails) && cfg.admin_emails.length && cfg.admin_emails) ||
    (Array.isArray(cfg.to_emails) && cfg.to_emails.filter(Boolean).length && cfg.to_emails.filter(Boolean)) ||
    (cfg.admin_email ? [cfg.admin_email] : []);

  // Admin emails were gated by both the old global switches and the admin
  // role switches; an event counts as on only if neither turned it off.
  const adminOn = (key, fallback) => {
    const role = adminTriggers[key];
    const global = legacy[key];
    if (role === false || global === false) return false;
    if (role === true || global === true) return true;
    return fallback;
  };

  return {
    enabled: cfg.booking_notifications_enabled !== false,
    admin_emails: adminEmails.join(', '),
    admin_name: cfg.admin_name || 'GoShuttle Admin',
    subject_template: cfg.subject_template || 'New Booking Request #{booking_id}',
    admin: Object.fromEntries(EVENTS.map((e) => [e.key, adminOn(e.key, e.key !== 'payment_received')])),
    superadmin_enabled: roles.superadmin?.enabled === true && Boolean(roles.superadmin?.email),
    superadmin_email: roles.superadmin?.email || '',
    superadmin: Object.fromEntries(EVENTS.map((e) => [e.key, superTriggers[e.key] !== false])),
  };
}

function configFromNotifications(n, rawConfig = {}) {
  const adminEmails = splitEmails(n.admin_emails);
  const adminTriggers = { ...n.admin };
  return {
    ...rawConfig,
    booking_notifications_enabled: n.enabled,
    admin_email: adminEmails[0] || '',
    admin_emails: adminEmails,
    to_emails: adminEmails,
    admin_name: n.admin_name.trim() || 'GoShuttle Admin',
    subject_template: n.subject_template.trim() || 'New Booking Request #{booking_id}',
    notification_triggers: adminTriggers,
    role_recipients: {
      ...(rawConfig.role_recipients || {}),
      admin: { email: adminEmails[0] || '', emails: adminEmails, enabled: true, triggers: adminTriggers },
      superadmin: {
        email: n.superadmin_email.trim(),
        enabled: n.superadmin_enabled && Boolean(n.superadmin_email.trim()),
        triggers: { ...n.superadmin },
      },
    },
    updated_at: new Date().toISOString(),
  };
}

function formFromSettings(s) {
  const contact = s.app_contact_info && typeof s.app_contact_info === 'object' ? s.app_contact_info : {};
  const text = (v) => (typeof v === 'string' ? v : '');
  return {
    company_name: text(s.company_name),
    contact: {
      phone: text(contact.phone),
      email: text(contact.email),
      emergency: text(contact.emergency),
      address: text(contact.address),
    },
    seo_meta_title: text(s.seo_meta_title),
    seo_meta_description: text(s.seo_meta_description?.description),
    seo_keywords: text(s.seo_keywords),
    og_title: text(s.og_title),
    og_description: text(s.og_description),
    og_url: text(s.og_url),
    notifications: notificationsFromConfig(s.booking_form_email_settings || {}),
  };
}

/** Converts the form into app_settings rows, keyed by setting_key. */
function rowsFromForm(form, raw) {
  const contact = raw.app_contact_info && typeof raw.app_contact_info === 'object' ? raw.app_contact_info : {};
  return {
    company_name: form.company_name.trim(),
    app_contact_info: { ...contact, ...Object.fromEntries(Object.entries(form.contact).map(([k, v]) => [k, v.trim()])) },
    seo_meta_title: form.seo_meta_title.trim(),
    seo_meta_description: { description: form.seo_meta_description.trim() },
    seo_keywords: form.seo_keywords.trim(),
    og_title: form.og_title.trim(),
    og_description: form.og_description.trim(),
    og_url: form.og_url.trim(),
    booking_form_email_settings: configFromNotifications(form.notifications, raw.booking_form_email_settings || {}),
  };
}

function validate(form) {
  const errors = {};
  if (form.contact.email && !EMAIL_RE.test(form.contact.email.trim())) errors.contact_email = 'Enter a valid email address';
  if (form.og_url && !/^https?:\/\/\S+$/i.test(form.og_url.trim())) errors.og_url = 'Enter a full URL starting with https://';
  const n = form.notifications;
  const admins = splitEmails(n.admin_emails);
  if (n.enabled && admins.length === 0) errors.admin_emails = 'Add at least one address, or turn notifications off';
  if (admins.some((e) => !EMAIL_RE.test(e))) errors.admin_emails = 'One or more addresses are not valid';
  if (n.enabled && n.superadmin_enabled && !EMAIL_RE.test(n.superadmin_email.trim())) {
    errors.superadmin_email = 'Enter the super admin’s email address';
  }
  return errors;
}

/** Which section each validation error belongs to, for the side nav badges. */
const ERROR_SECTION = { contact_email: 'general', og_url: 'seo', admin_emails: 'notifications', superadmin_email: 'notifications' };

// ---------------------------------------------------------------------------
// Small UI building blocks
// ---------------------------------------------------------------------------

function Card({ title, description, action, children, className = '' }) {
  return (
    <section className={`bg-white rounded-xl border border-gray-200 shadow-sm ${className}`}>
      {(title || action) && (
        <header className="flex items-start justify-between gap-4 px-5 sm:px-6 pt-5">
          <div>
            {title && <h3 className="text-sm font-semibold text-gray-900">{title}</h3>}
            {description && <p className="text-sm text-gray-500 mt-0.5">{description}</p>}
          </div>
          {action}
        </header>
      )}
      <div className="px-5 sm:px-6 py-5">{children}</div>
    </section>
  );
}

function Field({ label, hint, error, htmlFor, children, counter }) {
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1.5">
        <label htmlFor={htmlFor} className="text-sm font-medium text-gray-700">
          {label}
        </label>
        {counter}
      </div>
      {children}
      {error ? (
        <p className="text-xs text-red-600 mt-1.5 flex items-center gap-1">
          <Icon name="AlertCircle" size={12} /> {error}
        </p>
      ) : (
        hint && <p className="text-xs text-gray-500 mt-1.5">{hint}</p>
      )}
    </div>
  );
}

function CharCount({ value, ideal, max }) {
  const n = value.length;
  const tone = n === 0 ? 'text-gray-400' : n > max ? 'text-red-600' : n >= ideal[0] && n <= ideal[1] ? 'text-emerald-600' : 'text-amber-600';
  return (
    <span className={`text-xs tabular-nums ${tone}`}>
      {n}/{max}
    </span>
  );
}

function Toggle({ checked, onChange, label, id, disabled }) {
  return (
    <button
      type="button"
      id={id}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/40 disabled:opacity-40 disabled:cursor-not-allowed ${
        checked ? 'bg-primary' : 'bg-gray-300'
      }`}
    >
      <span
        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0.5'
        }`}
      />
    </button>
  );
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return typeof window !== 'undefined' ? window.location.host : 'goshuttle.ph';
  }
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

const AppSettings = ({ onNavigate }) => {
  const { user, userProfile, refreshUserProfile } = useAuth();
  const { refreshMetaTags } = useAppSettings();

  const [raw, setRaw] = useState({});
  const [form, setForm] = useState(null);
  const [initial, setInitial] = useState(null);
  const [images, setImages] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [toast, setToast] = useState(null);
  const [section, setSection] = useState(() => {
    if (typeof window === 'undefined') return 'general';
    const fromHash = window.location.hash.replace('#settings-', '');
    return SECTIONS.some((s) => s.id === fromHash) ? fromHash : 'general';
  });

  const notify = useCallback((type, text) => {
    setToast({ type, text, id: Date.now() });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), toast.type === 'error' ? 7000 : 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    const { data, error } = await supabase?.from('app_settings')?.select('setting_key, setting_value');
    if (error) {
      setLoadError(error.message || 'Could not load settings');
      setLoading(false);
      return;
    }
    const obj = {};
    (data || []).forEach((row) => {
      obj[row.setting_key] = row.setting_value;
    });
    const f = formFromSettings(obj);
    setRaw(obj);
    setForm(f);
    setInitial(f);
    setImages(Object.fromEntries([...BRAND_IMAGES.map((i) => i.key), 'og_image'].map((k) => [k, obj[k]?.url || ''])));
    setShowErrors(false);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const goTo = (id) => {
    setSection(id);
    if (typeof window !== 'undefined') window.history.replaceState(null, '', `#settings-${id}`);
  };

  // ---- dirty tracking ----------------------------------------------------
  const changedKeys = useMemo(() => {
    if (!form || !initial) return [];
    const now = rowsFromForm(form, raw);
    const before = rowsFromForm(initial, raw);
    return Object.keys(now).filter((k) => {
      if (k === 'booking_form_email_settings') {
        const strip = ({ updated_at, ...rest }) => rest;
        return JSON.stringify(strip(now[k])) !== JSON.stringify(strip(before[k]));
      }
      return JSON.stringify(now[k]) !== JSON.stringify(before[k]);
    });
  }, [form, initial, raw]);
  const dirty = changedKeys.length > 0;

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const errors = useMemo(() => (form ? validate(form) : {}), [form]);
  const visibleErrors = showErrors ? errors : {};
  const sectionsWithErrors = new Set(Object.keys(visibleErrors).map((k) => ERROR_SECTION[k]));

  const set = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));
  const setContact = (key, value) => setForm((prev) => ({ ...prev, contact: { ...prev.contact, [key]: value } }));
  const setNotif = (patch) => setForm((prev) => ({ ...prev, notifications: { ...prev.notifications, ...patch } }));

  // ---- persistence -------------------------------------------------------
  const upsertRows = async (rows) => {
    const { error } = await supabase?.from('app_settings')?.upsert(
      rows.map(([setting_key, setting_value]) => ({
        setting_key,
        setting_value,
        updated_at: new Date().toISOString(),
        updated_by: user?.id,
      })),
      { onConflict: 'setting_key' },
    );
    if (error) throw new Error(error.message);
    setRaw((prev) => ({ ...prev, ...Object.fromEntries(rows) }));
  };

  const save = async () => {
    if (Object.keys(errors).length) {
      setShowErrors(true);
      const first = ERROR_SECTION[Object.keys(errors)[0]];
      if (first) goTo(first);
      notify('error', 'Fix the highlighted fields before saving.');
      return;
    }
    setSaving(true);
    try {
      const all = rowsFromForm(form, raw);
      await upsertRows(changedKeys.map((k) => [k, all[k]]));
      setInitial(form);
      setShowErrors(false);
      setTimeout(() => refreshMetaTags?.(), 100);
      notify('success', 'Settings saved.');
    } catch (err) {
      notify('error', `Could not save settings: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    setForm(initial);
    setShowErrors(false);
  };

  const saveImage = async (key, result) => {
    const url = result?.url || result?.signedUrl || '';
    setImages((prev) => ({ ...prev, [key]: url }));
    try {
      await upsertRows([[key, { url, alt: IMAGE_ALT[key] }]]);
      setTimeout(() => refreshMetaTags?.(), 100);
      notify('success', url ? 'Image updated.' : 'Image removed.');
    } catch (err) {
      notify('error', `Could not save image: ${err.message}`);
    }
  };

  /** Keeps the sender shown in booking email settings in step with the mailbox. */
  const syncSender = async (mailbox) => {
    if (!mailbox) return;
    const current = raw.booking_form_email_settings || {};
    const next = {
      ...current,
      from_name: mailbox.from_name || current.from_name,
      from_email: mailbox.from_email || mailbox.username || current.from_email,
    };
    try {
      await upsertRows([['booking_form_email_settings', next]]);
    } catch {
      // the mailbox itself saved; the sender label will sync on the next save
    }
  };

  // ---- render ------------------------------------------------------------
  if (loading) {
    return (
      <div className="flex items-center justify-center py-24 text-gray-500 text-sm">
        <Icon name="Loader2" className="animate-spin mr-2" size={18} />
        Loading settings…
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="max-w-lg mx-auto bg-white border border-red-200 rounded-xl p-6 text-center">
        <Icon name="AlertTriangle" className="mx-auto text-red-500 mb-2" size={24} />
        <p className="text-sm text-gray-800 font-medium">Settings could not be loaded</p>
        <p className="text-sm text-gray-500 mt-1">{loadError}</p>
        <button type="button" onClick={load} className="mt-4 px-4 py-2 text-sm font-medium rounded-lg bg-primary text-white hover:opacity-90">
          Try again
        </button>
      </div>
    );
  }

  const active = SECTIONS.find((s) => s.id === section) || SECTIONS[0];
  const n = form.notifications;
  const previewTitle = form.seo_meta_title || form.company_name || 'GoShuttle Pro';
  const previewDescription = form.seo_meta_description || 'Professional shuttle service in Metro Manila.';
  const siteUrl = form.og_url || (typeof window !== 'undefined' ? window.location.origin : '');

  return (
    <div className="max-w-6xl mx-auto pb-24">
      <div className="flex flex-col lg:flex-row gap-6 lg:gap-8">
        {/* Section navigation */}
        <nav aria-label="Settings sections" className="lg:w-56 lg:flex-shrink-0">
          <ul className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible -mx-1 px-1 pb-1 lg:sticky lg:top-6">
            {SECTIONS.map((s) => {
              const isActive = s.id === section;
              return (
                <li key={s.id} className="flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => goTo(s.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
                      isActive ? 'bg-white text-gray-900 shadow-sm ring-1 ring-gray-200' : 'text-gray-600 hover:text-gray-900 hover:bg-white/70'
                    }`}
                  >
                    <Icon name={s.icon} size={16} className={isActive ? 'text-primary' : 'text-gray-400'} />
                    <span className="flex-1 text-left">{s.label}</span>
                    {sectionsWithErrors.has(s.id) && <span className="h-2 w-2 rounded-full bg-red-500" aria-label="Has errors" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Section content */}
        <div className="flex-1 min-w-0 space-y-5">
          <div>
            <h2 className="text-xl font-semibold text-gray-900">{active.label}</h2>
            <p className="text-sm text-gray-500 mt-0.5">{active.description}</p>
          </div>

          {section === 'general' && (
            <>
              <Card title="Company">
                <Field label="Company name" htmlFor="company_name" hint="Used in page titles, emails and documents.">
                  <input
                    id="company_name"
                    className={inputClass}
                    value={form.company_name}
                    onChange={(e) => set('company_name', e.target.value)}
                    placeholder="GoShuttle Pro"
                  />
                </Field>
              </Card>

              <Card title="Contact details" description="How customers and partners can reach you.">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <Field label="Phone" htmlFor="contact_phone">
                    <input
                      id="contact_phone"
                      type="tel"
                      className={inputClass}
                      value={form.contact.phone}
                      onChange={(e) => setContact('phone', e.target.value)}
                      placeholder="+63 2 8888 4567"
                    />
                  </Field>
                  <Field label="Support email" htmlFor="contact_email" error={visibleErrors.contact_email}>
                    <input
                      id="contact_email"
                      type="email"
                      className={inputClass}
                      value={form.contact.email}
                      onChange={(e) => setContact('email', e.target.value)}
                      placeholder="support@goshuttle.ph"
                    />
                  </Field>
                  <Field label="Emergency hotline" htmlFor="contact_emergency">
                    <input
                      id="contact_emergency"
                      className={inputClass}
                      value={form.contact.emergency}
                      onChange={(e) => setContact('emergency', e.target.value)}
                      placeholder="117"
                    />
                  </Field>
                  <Field label="Office address" htmlFor="contact_address">
                    <input
                      id="contact_address"
                      className={inputClass}
                      value={form.contact.address}
                      onChange={(e) => setContact('address', e.target.value)}
                      placeholder="Makati City, Metro Manila"
                    />
                  </Field>
                </div>
              </Card>
            </>
          )}

          {section === 'branding' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {BRAND_IMAGES.map((img) => (
                <Card key={img.key} title={img.title} description={img.hint}>
                  <ImageUpload
                    bucketName="branding"
                    folder={img.folder}
                    maxSize={5 * 1024 * 1024}
                    acceptedTypes={IMAGE_TYPES}
                    currentImageUrl={images[img.key] || null}
                    onUploadSuccess={(result) => saveImage(img.key, result)}
                    onUploadError={(message) => notify('error', `${img.title} upload failed: ${message}`)}
                  />
                </Card>
              ))}
            </div>
          )}

          {section === 'seo' && (
            <>
              <Card title="Search engines">
                <div className="space-y-4">
                  <Field
                    label="Page title"
                    htmlFor="seo_meta_title"
                    hint="Aim for 50–60 characters. Falls back to the company name."
                    counter={<CharCount value={form.seo_meta_title} ideal={[50, 60]} max={70} />}
                  >
                    <input
                      id="seo_meta_title"
                      className={inputClass}
                      value={form.seo_meta_title}
                      onChange={(e) => set('seo_meta_title', e.target.value)}
                      placeholder="GoShuttle Pro – Premium Shuttle Service in Metro Manila"
                      maxLength={70}
                    />
                  </Field>
                  <Field
                    label="Meta description"
                    htmlFor="seo_meta_description"
                    hint="Aim for 150–160 characters."
                    counter={<CharCount value={form.seo_meta_description} ideal={[120, 160]} max={160} />}
                  >
                    <textarea
                      id="seo_meta_description"
                      className={textareaClass}
                      rows={3}
                      value={form.seo_meta_description}
                      onChange={(e) => set('seo_meta_description', e.target.value)}
                      placeholder="Reliable corporate and airport shuttle service in Metro Manila with a modern fleet and 24/7 support."
                      maxLength={160}
                    />
                  </Field>
                  <Field label="Keywords" htmlFor="seo_keywords" hint="Comma-separated.">
                    <input
                      id="seo_keywords"
                      className={inputClass}
                      value={form.seo_keywords}
                      onChange={(e) => set('seo_keywords', e.target.value)}
                      placeholder="shuttle service, airport transfer, corporate travel, Metro Manila"
                    />
                  </Field>

                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
                    <p className="text-xs font-medium text-gray-500 mb-2">Search result preview</p>
                    <p className="text-xs text-gray-600 truncate">{hostOf(siteUrl)}</p>
                    <p className="text-[17px] leading-snug text-[#1a0dab] truncate">{previewTitle}</p>
                    <p className="text-sm text-gray-600 line-clamp-2">{previewDescription}</p>
                  </div>
                </div>
              </Card>

              <Card title="Social sharing" description="Shown when a link to the site is shared on Facebook, Messenger, LinkedIn or X.">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="space-y-4">
                    <Field label="Share title" htmlFor="og_title" hint="Leave blank to use the page title.">
                      <input
                        id="og_title"
                        className={inputClass}
                        value={form.og_title}
                        onChange={(e) => set('og_title', e.target.value)}
                        placeholder={form.seo_meta_title || 'GoShuttle Pro'}
                      />
                    </Field>
                    <Field label="Share description" htmlFor="og_description" hint="Leave blank to use the meta description.">
                      <textarea
                        id="og_description"
                        className={textareaClass}
                        rows={3}
                        value={form.og_description}
                        onChange={(e) => set('og_description', e.target.value)}
                        placeholder={form.seo_meta_description}
                      />
                    </Field>
                    <Field label="Website URL" htmlFor="og_url" error={visibleErrors.og_url} hint="Leave blank to use the current domain.">
                      <input
                        id="og_url"
                        type="url"
                        className={inputClass}
                        value={form.og_url}
                        onChange={(e) => set('og_url', e.target.value)}
                        placeholder="https://goshuttle.ph"
                      />
                    </Field>
                    <Field label="Share image" hint="1200×630 px works best. Saves as soon as it uploads.">
                      <ImageUpload
                        bucketName="branding"
                        folder="social"
                        maxSize={5 * 1024 * 1024}
                        acceptedTypes={IMAGE_TYPES}
                        currentImageUrl={images.og_image || null}
                        onUploadSuccess={(result) => saveImage('og_image', result)}
                        onUploadError={(message) => notify('error', `Share image upload failed: ${message}`)}
                      />
                    </Field>
                  </div>

                  <div>
                    <p className="text-xs font-medium text-gray-500 mb-2">Link preview</p>
                    <div className="rounded-lg border border-gray-200 overflow-hidden bg-white">
                      <div className="aspect-[1200/630] bg-gray-100 flex items-center justify-center">
                        {images.og_image || images.branding_logo ? (
                          <img
                            src={images.og_image || images.branding_logo}
                            alt=""
                            className={`w-full h-full ${images.og_image ? 'object-cover' : 'object-contain p-8'}`}
                          />
                        ) : (
                          <Icon name="Image" size={28} className="text-gray-300" />
                        )}
                      </div>
                      <div className="px-3 py-2.5 border-t border-gray-200 bg-gray-50">
                        <p className="text-[11px] uppercase tracking-wide text-gray-500 truncate">{hostOf(siteUrl)}</p>
                        <p className="text-sm font-semibold text-gray-900 truncate">{form.og_title || previewTitle}</p>
                        <p className="text-xs text-gray-600 line-clamp-2">{form.og_description || previewDescription}</p>
                      </div>
                    </div>
                  </div>
                </div>
              </Card>
            </>
          )}

          {section === 'my-account' && (
            <Card
              title="Sign-in details"
              description={`You are signed in as ${['super_admin', 'superadmin'].includes(userProfile?.role) ? 'a Super Admin' : 'an Admin'}. Changing your email or password signs you in with the new details from your next sign-in.`}
            >
              {userProfile ? (
                <AccountCredentialsForm account={userProfile} isSelf onSaved={() => refreshUserProfile?.()} />
              ) : (
                <p className="text-sm text-gray-500">Loading your account…</p>
              )}
            </Card>
          )}

          {section === 'demo-logins' && <DemoLoginSettings />}

          {section === 'email' && (
            <>
              <MailboxSettings onSaved={syncSender} />

              <Card>
                <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                  <div className="h-10 w-10 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center flex-shrink-0">
                    <Icon name="FileText" size={18} />
                  </div>
                  <div className="flex-1">
                    <p className="text-sm font-semibold text-gray-900">Email templates</p>
                    <p className="text-sm text-gray-500">Edit the wording and layout of booking confirmations and notifications.</p>
                  </div>
                  {onNavigate && (
                    <button
                      type="button"
                      onClick={() => onNavigate('email-templates')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50"
                    >
                      Open templates <Icon name="ArrowRight" size={14} />
                    </button>
                  )}
                </div>
              </Card>
            </>
          )}

          {section === 'notifications' && (
            <>
              <Card>
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-gray-900">Team notification emails</p>
                    <p className="text-sm text-gray-500">
                      Email your team about booking activity. Customer confirmations are sent regardless of this setting.
                    </p>
                  </div>
                  <Toggle id="notif_enabled" label="Team notification emails" checked={n.enabled} onChange={(v) => setNotif({ enabled: v })} />
                </div>
              </Card>

              <div className={n.enabled ? 'space-y-5' : 'space-y-5 opacity-50 pointer-events-none select-none'} aria-disabled={!n.enabled}>
                <Card title="Recipients">
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="md:col-span-2">
                        <Field
                          label="Admin team"
                          htmlFor="admin_emails"
                          error={visibleErrors.admin_emails}
                          hint="One or more addresses, separated by commas."
                        >
                          <input
                            id="admin_emails"
                            className={inputClass}
                            value={n.admin_emails}
                            onChange={(e) => setNotif({ admin_emails: e.target.value })}
                            placeholder="admin@goshuttle.ph, ops@goshuttle.ph"
                          />
                        </Field>
                      </div>
                      <Field label="Greeting name" htmlFor="admin_name" hint="How the email addresses them.">
                        <input
                          id="admin_name"
                          className={inputClass}
                          value={n.admin_name}
                          onChange={(e) => setNotif({ admin_name: e.target.value })}
                          placeholder="GoShuttle Admin"
                        />
                      </Field>
                    </div>

                    <div className="rounded-lg border border-gray-200 p-4">
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <p className="text-sm font-medium text-gray-900">Super admin</p>
                          <p className="text-xs text-gray-500">A separate address that can get its own selection of alerts.</p>
                        </div>
                        <Toggle
                          id="superadmin_enabled"
                          label="Super admin notifications"
                          checked={n.superadmin_enabled}
                          onChange={(v) => setNotif({ superadmin_enabled: v })}
                        />
                      </div>
                      {n.superadmin_enabled && (
                        <div className="mt-3">
                          <Field label="Super admin email" htmlFor="superadmin_email" error={visibleErrors.superadmin_email}>
                            <input
                              id="superadmin_email"
                              type="email"
                              className={inputClass}
                              value={n.superadmin_email}
                              onChange={(e) => setNotif({ superadmin_email: e.target.value })}
                              placeholder="owner@goshuttle.ph"
                            />
                          </Field>
                        </div>
                      )}
                    </div>
                  </div>
                </Card>

                <Card title="Events" description="Choose which events email each recipient.">
                  <div className="-mx-5 sm:-mx-6 overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-y border-gray-200 bg-gray-50 text-xs font-medium text-gray-500">
                          <th scope="col" className="text-left font-medium px-5 sm:px-6 py-2.5">Event</th>
                          <th scope="col" className="font-medium px-4 py-2.5 w-28 text-center">Admin team</th>
                          <th scope="col" className="font-medium px-5 sm:px-6 py-2.5 w-28 text-center">Super admin</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {EVENTS.map((e) => (
                          <tr key={e.key}>
                            <td className="px-5 sm:px-6 py-3">
                              <p className="font-medium text-gray-900">{e.label}</p>
                              <p className="text-xs text-gray-500">{e.hint}</p>
                            </td>
                            <td className="px-4 py-3 text-center">
                              <input
                                type="checkbox"
                                aria-label={`${e.label}: admin team`}
                                checked={n.admin[e.key]}
                                onChange={(ev) => setNotif({ admin: { ...n.admin, [e.key]: ev.target.checked } })}
                                className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-blue-600/40"
                              />
                            </td>
                            <td className="px-5 sm:px-6 py-3 text-center">
                              <input
                                type="checkbox"
                                aria-label={`${e.label}: super admin`}
                                disabled={!n.superadmin_enabled}
                                checked={n.superadmin_enabled && n.superadmin[e.key]}
                                onChange={(ev) => setNotif({ superadmin: { ...n.superadmin, [e.key]: ev.target.checked } })}
                                className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-blue-600/40 disabled:opacity-30"
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>

                <Card title="Subject line">
                  <Field
                    label="Admin notification subject"
                    htmlFor="subject_template"
                    hint="Placeholders: {booking_id}, {customer_name}, {route}"
                  >
                    <input
                      id="subject_template"
                      className={inputClass}
                      value={n.subject_template}
                      onChange={(e) => setNotif({ subject_template: e.target.value })}
                      placeholder="New Booking Request #{booking_id}"
                    />
                  </Field>
                </Card>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Unsaved changes bar */}
      <div
        className={`fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-4 pointer-events-none transition-all duration-200 ${
          dirty ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0'
        }`}
        aria-hidden={!dirty}
      >
        <div className="pointer-events-auto flex items-center gap-3 sm:gap-4 bg-gray-900 text-white rounded-xl shadow-2xl pl-4 pr-2 py-2 max-w-xl w-full">
          <Icon name="CircleDot" size={16} className="text-amber-400 flex-shrink-0" />
          <p className="text-sm flex-1">
            Unsaved changes
            <span className="hidden sm:inline text-gray-400"> · {changedKeys.length} setting{changedKeys.length === 1 ? '' : 's'}</span>
          </p>
          <button
            type="button"
            onClick={discard}
            disabled={saving || !dirty}
            tabIndex={dirty ? 0 : -1}
            className="px-3 py-1.5 text-sm font-medium rounded-lg text-gray-300 hover:text-white hover:bg-white/10 disabled:opacity-50"
          >
            Discard
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving || !dirty}
            tabIndex={dirty ? 0 : -1}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 text-sm font-semibold rounded-lg bg-white text-gray-900 hover:bg-gray-100 disabled:opacity-60"
          >
            {saving && <Icon name="Loader2" size={14} className="animate-spin" />}
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>

      {/* Toast */}
      {toast && (
        <div
          key={toast.id}
          role="status"
          className={`fixed top-20 right-4 z-50 max-w-sm flex items-start gap-2 rounded-lg border px-4 py-3 shadow-lg text-sm ${
            toast.type === 'success' ? 'bg-white border-emerald-200 text-gray-800' : 'bg-white border-red-200 text-gray-800'
          }`}
        >
          <Icon
            name={toast.type === 'success' ? 'CheckCircle2' : 'AlertCircle'}
            size={16}
            className={`mt-0.5 flex-shrink-0 ${toast.type === 'success' ? 'text-emerald-600' : 'text-red-600'}`}
          />
          <p className="flex-1">{toast.text}</p>
          <button type="button" onClick={() => setToast(null)} className="text-gray-400 hover:text-gray-600" aria-label="Dismiss">
            <Icon name="X" size={14} />
          </button>
        </div>
      )}
    </div>
  );
};

export default AppSettings;
