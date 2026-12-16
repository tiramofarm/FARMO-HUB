# FARMO HUB — Security Specification (Phase 0)

## 1. Data Invariants
1. **Strict Tenant Isolation**: Every operational, financial, investor, inventory, and AI document lives inside `/tenants/{tenantId}/...`. A user authenticated as Tenant A can never read, list, create, update, or delete any document inside Tenant B unless they hold a verified `tenant_memberships/{tenantB_uid}` record with `status == 'active'`.
2. **Founder Privacy Boundary**: The Founder (`tiramofarm@gmail.com` or `platform_users/{uid}.platformRole == 'founder'`) controls platform configuration, subscription plans, tenant status, and aggregate analytics, but does **not** receive blanket read/write access to private customer tenant business subcollections. Support access to another tenant requires an explicit `support_grants/{tenantId}_{supportUid}` record created by that tenant's `tenant_super_admin` with `active == true` and `expiresAt > request.time`.
3. **Immutable Identity & Membership Binding**: On every tenant write, `incoming().tenantId == tenantId` and `incoming().createdBy == request.auth.uid` (on create) must hold, and `createdAt` / `createdBy` / `tenantId` are immutable after creation.
4. **Investor Isolation**: A user with `role == 'investor'` in `tenant_memberships` may ONLY read their own `investors/{investorId}` document (`membership.investorId == investorId`) and approved `profit_sharing` cycles; they cannot read other investors, payroll, or raw operational ledgers.
5. **Audit Log Immutability**: `audit_logs` and `platform_audit_logs` are append-only (`allow create`); `update` and `delete` are denied for all client roles.
6. **Temporal & Double-Entry Integrity**: `createdAt == request.time` on creation, `updatedAt == request.time` on update. Journal entries enforce `debitTotal == creditTotal`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Cross-Tenant Read**: User of `tenant_a` attempts `get(/tenants/tenant_b/transactions/tx1)`.
2. **Cross-Tenant List**: User of `tenant_a` attempts `list(/tenants/tenant_b/investors)`.
3. **Tenant Spoofing on Create**: User of `tenant_a` attempts `create(/tenants/tenant_a/transactions/tx2, { tenantId: 'tenant_b', ... })`.
4. **Self-Assigned Founder Role**: Unprivileged user attempts `create(/platform_users/{uid}, { platformRole: 'founder', ... })`.
5. **Self-Assigned Tenant Super Admin**: User attempts `create(/tenant_memberships/tenant_b_{uid}, { role: 'tenant_super_admin', ... })`.
6. **Founder Snooping Private Tenant**: Founder without an active `support_grant` or `tenant_membership` in `tenant_b` attempts `get(/tenants/tenant_b/sales/s1)`.
7. **Expired Support Grant**: Support Admin with `expiresAt < request.time` attempts `get(/tenants/tenant_b/transactions/tx1)`.
8. **Investor Reading Sibling Investor**: User with `role == 'investor'` (`investorId: 'inv_1'`) attempts `get(/tenants/tiramo_farm/investors/inv_2)`.
9. **Audit Log Tampering**: Tenant Super Admin attempts `update` or `delete` on `/tenants/tiramo_farm/audit_logs/log1`.
10. **Ghost Field / Shadow Update**: Authenticated member attempts `create` or `update` with an unexpected `__adminOverride: true` key or mutating `createdAt` / `createdBy`.
11. **Unverified Email Spoofing**: User with `email_verified == false` attempts to write to `/tenants/tiramo_farm/transactions/tx1`.
12. **ID Poisoning**: Attacker attempts to create `/tenants/{2000_char_id}` or path with invalid characters (`../evil`).
