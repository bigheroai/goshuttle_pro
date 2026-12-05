import { useEffect, useState } from 'react';

/**
 * Quick-login cards for a sign-in page ('customer' or 'admin'), as configured
 * by admins under Settings → Demo logins. Empty while demo mode is off.
 */
export function useDemoLogins(page) {
  const [accounts, setAccounts] = useState([]);
  useEffect(() => {
    let active = true;
    fetch(`/api/demo-logins?page=${encodeURIComponent(page)}`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : { accounts: [] }))
      .then((data) => active && setAccounts(Array.isArray(data?.accounts) ? data.accounts : []))
      .catch(() => active && setAccounts([]));
    return () => {
      active = false;
    };
  }, [page]);
  return accounts;
}
