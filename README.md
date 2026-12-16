# FARMO HUB — Integrated Mushroom Management System

Smart Farm Management, Business Intelligence & Commercial Multi-Tenant SaaS Platform.

## Arsitektur Multi-Tenant & Isolasi Data
- **Platform Layer**: `platform_users`, `subscription_plans`, `tenants`, `tenant_memberships`, `tenant_requests`, `platform_settings`, `feature_flags`, `support_tickets`, `support_grants`, `platform_payments`, `platform_announcements`, `platform_audit_logs`.
- **Tenant Subcollections (`/tenants/{tenantId}/...`)**: Seluruh data operasional (`transactions`, `journal_entries`, `opex_budgets`, `assets`, `baglog_batches`, `production_records`, `climate_records`, `employees`, `attendance_payroll`, `customers`, `sales`, `suppliers`, `inventory_items`, `inventory_movements`, `purchase_orders`, `investors`, `profit_sharing`, `simulations`, `tasks`, `approvals`, `documents`, `financial_periods`, `audit_logs`) diisolasi ketat per `tenantId` dan divalidasi oleh `firestore.rules`.
- **Founder Privacy Boundary**: Founder (`tiramofarm@gmail.com`) mengelola platform & paket langganan di **FARMO HUB CONTROL CENTER**, namun tidak memperoleh akses baca/tulis otomatis ke data privat tenant pelanggan tanpa `support_grants` berbatas waktu yang disetujui Tenant Admin.

## Modul Utama
1. **FARMO HUB Control Center (Founder)**: Statistik agregat SaaS (MRR, ARR, tenant aktif/trial), persetujuan registrasi tenant, konfigurasi dinamis paket langganan & feature flags, manajemen staf platform, pengumuman, dan audit platform.
2. **Farm Command Center**: KPI Omzet, OPEX, Laba Kotor/Bersih, Kas, Piutang, Utang, Panen, Baglog Aktif, Cost/KG, BEP, dan Smart Insight.
3. **Transaksi & Akuntansi Double-Entry**: Input tunggal dengan posting jurnal otomatis (`Debit = Kredit`), reversal/koreksi, OPEX vs Anggaran, CAPEX & penyusutan garis lurus, rekonsiliasi, dan financial period locking.
4. **Produksi, Siklus Baglog, Iklim ESP32 & Payroll**: Pencatatan panen per grade A/B/C, pelacakan batch baglog, estimasi panen terpisah dari data aktual, endpoint IoT `POST /api/iot/climate-ingest`, serta absensi & upah pekerja.
5. **Penjualan, CRM, Inventory & Pengadaan**: Pemisahan omzet usaha, konsinyasi, dan non-omzet, cetak Invoice PDF, CRM segmentasi pelanggan, kartu stok & mutasi, PR/PO dengan workflow approval, dan tautan dokumen Google Drive.
6. **Investor Management, Portal Privat & Profit Sharing**: Data investor dinamis (termasuk bootstrap awal Tiramo Farm: Wa Hendra, Nazah, Anjar, Syeikar), portal privat khusus investor, serta kalkulator Profit Sharing transparan (penyusutan, pengembalian CAPEX, Zakat 2,5%, dan laba ditahan).
7. **FARMO AI (`/api/farmo-ai/analyze`)**: Asisten Gemini server-side yang memverifikasi ID token Firebase, membaca data tenant aktif secara read-only melalui token pengguna, dan membedakan fakta aktual dengan estimasi.
8. **Impor & Ekspor 17-Sheet Excel + PDF**: Ekspor Excel 17 sheet standar `TIRAMO FARM IMS`, impor dengan pratinjau validasi & deteksi duplikat, serta cetak laporan PDF.

## Variabel Lingkungan (`.env.example`)
- `GEMINI_API_KEY`: Kunci API Gemini server-side.
- `APP_URL`: URL aplikasi terpasang.
- `PAYMENT_WEBHOOK_SECRET`: Secret HMAC SHA-256 untuk verifikasi webhook gateway pembayaran Indonesia (`POST /api/billing/webhook`).
- `IOT_INGEST_SECRET`: Secret perangkat ESP32 untuk endpoint `POST /api/iot/climate-ingest`.

## Pengujian & Verifikasi
- Lint aturan keamanan Firestore: `npx eslint firestore.rules`
- Typecheck: `npm run lint`
- Build produksi: `npm run build`
- Jalankan server: `npm run start`
