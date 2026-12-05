import React, { createContext, useContext, useMemo } from 'react';
import { hasPrivilege } from '../lib/staffPrivileges';

/*
 * Tells shared admin screens what the current viewer may do. The Admin
 * Dashboard renders without a provider, so everything is allowed there; the
 * Staff Dashboard wraps its modules in a provider holding the staff role's
 * privileges. The server enforces the same privileges independently.
 */
const StaffPrivilegesContext = createContext(null);

export const StaffPrivilegesProvider = ({ privileges, children }) => {
  const value = useMemo(() => ({ privileges: privileges || {} }), [privileges]);
  return <StaffPrivilegesContext.Provider value={value}>{children}</StaffPrivilegesContext.Provider>;
};

/** Returns can(module, action). Always true outside the Staff Dashboard. */
export const useCan = () => {
  const ctx = useContext(StaffPrivilegesContext);
  return (moduleKey, action = 'view') => (ctx ? hasPrivilege(ctx.privileges, moduleKey, action) : true);
};

/** True when rendered inside the Staff Dashboard. */
export const useIsStaffView = () => !!useContext(StaffPrivilegesContext);
