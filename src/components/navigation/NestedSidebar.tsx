import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Shield,
  X,
} from 'lucide-react';
import type { MainNavItem, NavLeafItem, TenantRoute } from '../../config/navigation';
import { getTransitionForMode, MOTION_SPRINGS } from '../../config/motion';
import { useMotionSettings } from '../../context/MotionContext';
import type { PlatformUser, Tenant, TenantMembership } from '../../types/farmo';
import { BrandLogo } from '../branding/BrandLogo';
import { TenantLogo } from '../branding/TenantLogo';
import { MotionButton, MotionDrawer, MotionIcon } from '../motion/MotionPrimitives';

interface NestedSidebarProps {
  navItems: MainNavItem[];
  activeRoute: TenantRoute;
  onSelectRoute: (route: TenantRoute) => void;
  activeTenant: Tenant;
  activeMembership: TenantMembership;
  activeTenantLogoUrl: string | null;
  platformUser: PlatformUser | null;
  onEnterFounderCenter: () => void;
  onSwitchWorkspace: () => void;
  onSignOut: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

function containsSub(item: MainNavItem | NavLeafItem, subId?: string): boolean {
  if (!subId) return false;
  if ('children' in item && item.children) {
    return item.children.some((c) => c.id === subId || containsSub(c, subId));
  }
  return false;
}

export function NestedSidebar({
  navItems,
  activeRoute,
  onSelectRoute,
  activeTenant,
  activeMembership,
  activeTenantLogoUrl,
  platformUser,
  onEnterFounderCenter,
  onSwitchWorkspace,
  onSignOut,
  mobileOpen,
  onCloseMobile,
}: NestedSidebarProps) {
  const { effectiveMode, haptic } = useMotionSettings();
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('farmo_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => ({
    [activeRoute.main]: true,
  }));

  useEffect(() => {
    try {
      localStorage.setItem('farmo_sidebar_collapsed', collapsed ? '1' : '0');
    } catch {
      // ignore storage failure
    }
  }, [collapsed]);

  // Auto-expand parent menus when active route changes
  useEffect(() => {
    setOpenGroups((prev) => {
      const next = { ...prev, [activeRoute.main]: true };
      const mainNode = navItems.find((n) => n.id === activeRoute.main);
      if (mainNode?.children && activeRoute.sub) {
        for (const l2 of mainNode.children) {
          if (l2.children && containsSub(l2, activeRoute.sub)) {
            next[`${mainNode.id}:${l2.id}`] = true;
          }
        }
      }
      return next;
    });
  }, [activeRoute.main, activeRoute.sub, navItems]);

  const toggleGroup = (key: string) => {
    haptic('selection');
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const renderTree = (isMobile: boolean) => (
    <nav
      aria-label="Navigasi Workspace"
      className="flex-1 min-h-0 p-2.5 space-y-1 overflow-y-auto overscroll-contain farmo-momentum-scroll"
    >
      {navItems.map((main) => {
        const Icon = main.icon;
        const hasChildren = Boolean(main.children && main.children.length > 0);
        const isMainActive = activeRoute.main === main.id;
        const isExpanded = Boolean(openGroups[main.id]);

        if (collapsed && !isMobile) {
          return (
            <button
              key={main.id}
              type="button"
              title={main.label}
              onClick={() => {
                haptic('selection');
                if (hasChildren) {
                  setCollapsed(false);
                  setOpenGroups((p) => ({ ...p, [main.id]: true }));
                }
                onSelectRoute({ main: main.id, sub: main.defaultSub });
              }}
              className={`relative w-full flex items-center justify-center p-2.5 rounded-lg transition-colors ${
                isMainActive
                  ? 'bg-[#0C3B2E] text-white'
                  : 'text-[#44544A] dark:text-[#96AEA0] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]'
              }`}
            >
              <MotionIcon active={isMainActive}>
                <Icon className="w-4 h-4" />
              </MotionIcon>
            </button>
          );
        }

        return (
          <div key={main.id} className="space-y-0.5">
            <button
              type="button"
              onClick={() => {
                haptic('selection');
                if (hasChildren) {
                  toggleGroup(main.id);
                  if (!isMainActive) {
                    onSelectRoute({ main: main.id, sub: main.defaultSub });
                  }
                } else {
                  onSelectRoute({ main: main.id });
                  if (isMobile) onCloseMobile();
                }
              }}
              className={`relative w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors ${
                isMainActive && !hasChildren
                  ? 'text-white'
                  : isMainActive
                    ? 'bg-[#EAF2EC] dark:bg-[#142B21] text-[#0C3B2E] dark:text-[#EAF3ED] font-semibold'
                    : 'text-[#44544A] dark:text-[#96AEA0] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]'
              }`}
            >
              {isMainActive && !hasChildren && (
                <motion.span
                  layoutId={effectiveMode === 'full' && !isMobile ? 'farmo-sidebar-active' : undefined}
                  transition={MOTION_SPRINGS.micro}
                  className="absolute inset-0 rounded-lg bg-[#0C3B2E] -z-0"
                />
              )}
              <span className="relative z-10 flex items-center gap-2.5 min-w-0">
                <MotionIcon active={isMainActive} className="shrink-0">
                  <Icon className="w-4 h-4" />
                </MotionIcon>
                <span className="truncate">{main.label}</span>
              </span>
              {hasChildren && (
                <motion.span
                  animate={{ rotate: isExpanded ? 180 : 0 }}
                  transition={getTransitionForMode(effectiveMode, 'micro')}
                  className="relative z-10 shrink-0 opacity-75"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </motion.span>
              )}
            </button>

            {/* Level 2 Nested Submenus */}
            <AnimatePresence initial={false}>
              {hasChildren && isExpanded && (
                <motion.div
                  initial={effectiveMode === 'minimal' ? false : { opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={effectiveMode === 'minimal' ? undefined : { opacity: 0, height: 0 }}
                  transition={getTransitionForMode(effectiveMode, 'micro', true)}
                  className="overflow-hidden pl-3.5 ml-3 border-l border-[#DCE6DE] dark:border-[#1E3B2E] space-y-0.5"
                >
                  {main.children!.map((l2) => {
                    const hasL3 = Boolean(l2.children && l2.children.length > 0);
                    const l2Key = `${main.id}:${l2.id}`;
                    const l2Expanded = Boolean(openGroups[l2Key]);
                    const isL2Active = isMainActive && activeRoute.sub === l2.id;
                    const isL2BranchActive = isMainActive && hasL3 && containsSub(l2, activeRoute.sub);
                    const L2Icon = l2.icon;

                    return (
                      <div key={l2.id} className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            haptic('selection');
                            if (hasL3) {
                              toggleGroup(l2Key);
                            } else {
                              onSelectRoute({ main: main.id, sub: l2.id });
                              if (isMobile) onCloseMobile();
                            }
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-[11.5px] transition-colors ${
                            isL2Active
                              ? 'bg-[#0C3B2E] text-white font-semibold'
                              : isL2BranchActive
                                ? 'text-[#0C3B2E] dark:text-[#86C390] font-semibold bg-[#F2F6F3] dark:bg-[#132920]'
                                : 'text-[#54665B] dark:text-[#96AEA0] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            {L2Icon && <L2Icon className="w-3.5 h-3.5 shrink-0 opacity-85" />}
                            <span className="truncate">{l2.label}</span>
                          </span>
                          {hasL3 && (
                            <motion.span
                              animate={{ rotate: l2Expanded ? 90 : 0 }}
                              transition={getTransitionForMode(effectiveMode, 'micro')}
                              className="shrink-0 opacity-70"
                            >
                              <ChevronRight className="w-3 h-3" />
                            </motion.span>
                          )}
                        </button>

                        {/* Level 3 Nested Items */}
                        <AnimatePresence initial={false}>
                          {hasL3 && l2Expanded && (
                            <motion.div
                              initial={effectiveMode === 'minimal' ? false : { opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={effectiveMode === 'minimal' ? undefined : { opacity: 0, height: 0 }}
                              transition={getTransitionForMode(effectiveMode, 'micro', true)}
                              className="overflow-hidden pl-3 ml-2 border-l border-[#E2E8E3] dark:border-[#1B3529] space-y-0.5"
                            >
                              {l2.children!.map((l3) => {
                                const isL3Active = isMainActive && activeRoute.sub === l3.id;
                                return (
                                  <button
                                    key={l3.id}
                                    type="button"
                                    onClick={() => {
                                      haptic('selection');
                                      onSelectRoute({ main: main.id, sub: l3.id, third: l2.id });
                                      if (isMobile) onCloseMobile();
                                    }}
                                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-[11px] transition-colors ${
                                      isL3Active
                                        ? 'bg-[#0C3B2E] text-white font-semibold'
                                        : 'text-[#5B6D62] dark:text-[#96AEA0] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]'
                                    }`}
                                  >
                                    <span className="w-1.5 h-1.5 rounded-full bg-current opacity-60 shrink-0" />
                                    <span className="truncate">{l3.label}</span>
                                  </button>
                                );
                              })}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        );
      })}
    </nav>
  );

  return (
    <>
      {/* Desktop Collapsible Nested Sidebar — Fixed height with independent scroll */}
      <aside
        className={`hidden lg:flex lg:flex-col h-full shrink-0 overflow-hidden border-r border-[#E2E8E3] dark:border-[#1B3529] bg-white dark:bg-[#0D1E17] transition-[width] duration-200 ${
          collapsed ? 'w-[74px]' : 'w-[268px]'
        }`}
      >
        <div className="shrink-0 px-3.5 py-3.5 border-b border-[#EBF0EC] dark:border-[#183025] space-y-3">
          <div className="flex items-center justify-between gap-2">
            {!collapsed ? (
              <BrandLogo variant="lockup" size="sm" />
            ) : (
              <BrandLogo variant="compact" size="sm" />
            )}
            <button
              type="button"
              onClick={() => {
                haptic('tap');
                setCollapsed((v) => !v);
              }}
              title={collapsed ? 'Perluas Sidebar' : 'Ciutkan Sidebar'}
              aria-label={collapsed ? 'Perluas Sidebar' : 'Ciutkan Sidebar'}
              className="p-1.5 rounded-lg text-[#5B6D62] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] shrink-0"
            >
              {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>
          </div>

          {!collapsed && (
            <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg bg-[#F6F8F6] dark:bg-[#13281F] border border-[#E2E8E3] dark:border-[#1B3529]">
              <TenantLogo
                tenantName={activeTenant.name}
                logoUrl={activeTenantLogoUrl}
                size="sm"
              />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#0C3B2E] dark:text-[#EAF3ED] truncate">
                  {activeTenant.name}
                </div>
                <div className="text-[11px] text-[#5B6D62] dark:text-[#96AEA0] truncate font-mono">
                  {activeMembership.role}
                </div>
              </div>
            </div>
          )}
        </div>

        {renderTree(false)}

        <div className="shrink-0 p-2.5 border-t border-[#EBF0EC] dark:border-[#183025] space-y-1 text-xs">
          {platformUser && ['founder', 'platform_admin', 'support_admin'].includes(platformUser.platformRole) && (
            <button
              type="button"
              title="Founder Control Center"
              onClick={onEnterFounderCenter}
              className={`w-full flex items-center ${collapsed ? 'justify-center' : 'gap-2 px-3'} py-2 rounded-lg text-[#BB8A52] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21] font-medium`}
            >
              <Shield className="w-3.5 h-3.5 shrink-0" />
              {!collapsed && <span className="truncate">Founder Control Center</span>}
            </button>
          )}
          <button
            type="button"
            title="Ganti Workspace"
            onClick={onSwitchWorkspace}
            className={`w-full flex items-center ${collapsed ? 'justify-center' : 'gap-2 px-3'} py-2 rounded-lg text-[#5B6D62] dark:text-[#96AEA0] hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]`}
          >
            <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
            {!collapsed && <span className="truncate">Ganti Workspace</span>}
          </button>
          <button
            type="button"
            title="Keluar"
            onClick={onSignOut}
            className={`w-full flex items-center ${collapsed ? 'justify-center' : 'gap-2 px-3'} py-2 rounded-lg text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30`}
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {!collapsed && <span className="truncate">Keluar</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Nested Spring Drawer */}
      <MotionDrawer open={mobileOpen} onClose={onCloseMobile}>
        <div className="flex flex-col h-full justify-between">
          <div className="flex flex-col min-h-0 flex-1">
            <div className="flex items-center justify-between gap-2 mb-3 pb-3 border-b border-[#EBF0EC] dark:border-[#183025]">
              <BrandLogo variant="lockup" size="sm" />
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Tutup menu"
                className="shrink-0 p-1.5 rounded-lg hover:bg-[#EFF3F0] dark:hover:bg-[#152B21]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderTree(true)}
          </div>
          <div className="pt-3 border-t border-[#EBF0EC] dark:border-[#183025] space-y-2">
            {platformUser && ['founder', 'platform_admin', 'support_admin'].includes(platformUser.platformRole) && (
              <MotionButton
                type="button"
                onClick={() => {
                  onCloseMobile();
                  onEnterFounderCenter();
                }}
                className="w-full py-2 text-xs rounded-lg border border-[#BB8A52] text-[#BB8A52] font-semibold"
              >
                Founder Control Center
              </MotionButton>
            )}
            <MotionButton
              type="button"
              onClick={() => {
                onCloseMobile();
                onSwitchWorkspace();
              }}
              className="w-full py-2 text-xs rounded-lg border border-[#D4DFD7] dark:border-[#244435]"
            >
              Ganti Workspace
            </MotionButton>
          </div>
        </div>
      </MotionDrawer>
    </>
  );
}
