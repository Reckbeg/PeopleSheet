# PeopleSheet

Template spreadsheet HR siap pakai untuk tim Indonesia.

PeopleSheet adalah perpustakaan template HR yang ringan dan mengutamakan privasi. Tidak perlu database karyawan. Tidak perlu login. Tidak perlu HRIS. Cukup download file XLSX yang sudah jadi dan isi dengan data Anda sendiri.

## Template

9 template HR lengkap, masing-masing dengan data contoh, rumus, dan validasi dropdown:

| Template | Sheet | Deskripsi |
|----------|-------|-----------|
| Attendance Tracker | 3 | Matriks presensi bulanan dengan tanggal otomatis dan sorotan akhir pekan |
| Leave Tracker | 3 | Hak cuti tahunan, log penggunaan, rumus saldo |
| PPh21 Tax Calculator | 4 | Kalkulator PPh21 bulanan dengan TER PP 58/2023 dan status PTKP |
| THR Tracker | 3 | Kelayakan, perhitungan, dan status pembayaran THR |
| BPJS Tracker | 3 | Iuran JHT, JP, JKK, JKM, dan BPJS Kesehatan untuk karyawan dan perusahaan |
| Performance Review | 3 | Evaluasi kinerja dengan penilaian KPI dan rating otomatis |
| Employee Master Data | 3 | Data pribadi, kepegawaian, dan karyawan dalam satu tempat |
| Overtime Tracker | 3 | Jam lembur dengan pengali tarif sesuai UU Ketenagakerjaan |
| Turnover Tracker | 3 | Catat resign, lacak alasan, hitung tingkat turnover per divisi |

## Fitur

- 🎨 **Semi-Customization** — Sesuaikan template sebelum download (tahun, hak cuti, periode THR, dll)
- 🇮🇩 **Bahasa Indonesia** — Semua UI dan konten dalam bahasa Indonesia untuk UMKM
- 🔒 **Privacy-first** — Data karyawan diisi di file setelah diunduh. Pengaturan opsional seperti nama perusahaan dikirim ke server melalui badan permintaan POST untuk membuat file. Aplikasi tidak menyimpan pengaturan itu dalam database; penyedia hosting dapat mencatat informasi teknis permintaan.
- 🛡️ **Security hardening** — Sanitasi formula injection, rate limiting per instance, dan header keamanan
- 📊 **Spreadsheet-native** — Setiap template dirancang untuk Excel dan Google Sheets.
- 💼 **Konteks Indonesia** — Format Rupiah, PPh21 TER, iuran BPJS, cuti tahunan.
- ♿ **Aksesibel** — Focus trap modal, aria labels, navigasi keyboard
- 🧪 **Tested** — Unit test katalog + route download + workbook generation

## Customization

Setiap template mendukung kustomisasi sebelum download:

- **Attendance Tracker** — Nama perusahaan, bulan
- **Leave Tracker** — Tahun, hak cuti tahunan default
- **PPh21 Tax Calculator** — Tahun pajak
- **THR Tracker** — Tahun THR
- **BPJS Tracker** — Tahun
- **Performance Review** — Periode evaluasi
- **Employee Master Data** — Nama perusahaan
- **Overtime Tracker** — Bulan
- **Turnover Tracker** — Tahun

Cukup klik "Sesuaikan" pada template, atur parameter, lalu klik "Buat & Unduh". Jangan isi data pribadi karyawan dalam pengaturan template.

API unduhan: `GET /templates/[slug]/download` mengunduh template default. Untuk pengaturan opsional, kirim `POST` ke URL yang sama dengan `Content-Type: application/json` dan badan JSON maksimal 4 KiB. Parameter kustomisasi di URL tidak lagi diterima. Respons tidak disimpan dalam cache dan aplikasi tidak mencatat nilai input.

## Operasional

- Health check endpoint: `GET /api/health`
- Sitemap: `https://peoplesheet.biz.id/sitemap.xml`
- CI: lint + test + build via GitHub Actions
- Download dibatasi 20 permintaan per menit per klien dan 240 per menit per instance, dengan maksimum 512 entri klien yang kedaluwarsa setelah satu menit dan empat pembuatan workbook bersamaan. Identitas IP diambil dari header Vercel hanya ketika runtime Vercel terdeteksi; host lain memakai satu kuota bersama untuk permintaan anonim. Pembatas ini tidak menyimpan data ke disk, tetapi bukan rate limit bersama lintas instance atau wilayah. Untuk perlindungan lintas instance, konfigurasikan rate limiting pada platform hosting (tanpa membuka akses langsung yang melewati pembatas tersebut).

## Tech Stack

- Next.js App Router
- TypeScript
- Tailwind CSS
- ExcelJS untuk generasi XLSX
- Vitest untuk testing

## Quick Start

```bash
npm install
npm run dev
```

Buka `http://localhost:3000`. Tidak perlu environment variables.

## Scripts

```bash
npm run dev        # Development server
npm run build      # Production build
npm run lint       # ESLint
npm test           # Vitest
```

## Architecture

```
src/
├── app/
│   ├── page.tsx                         → Landing page (Indonesian)
│   └── templates/[slug]/
│       └── download/route.ts            → XLSX download API (GET default / POST customization)
├── components/
│   ├── customize-modal.tsx              → Customization modal (focus trap, accessibility)
│   ├── download-button.tsx              → Download button with error handling
│   └── spreadsheet-preview.tsx          → Preview table component
└── lib/
    ├── templates.ts                     → Template catalog + customization configs
    ├── templates.test.ts                → Unit tests for catalog + workbook
    └── xlsx/
        ├── templates.ts                 → Workbook orchestrator
        ├── shared.ts                    → Shared styling + helper utilities
        └── builders/                    → Builder per template
```

## Filosofi

- **Privasi di atas segalanya** — Tanpa database karyawan dan tanpa akun.
- **Spreadsheet adalah source of truth** — Data karyawan tetap di tangan Anda.
- **Praktis untuk HR Indonesia** — Format Rupiah, regulasi lokal, konteks UMKM.
- **Terbuka dan gratis** — Open-source, gratis selamanya. PeopleSheet adalah resource publik, bukan produk berbayar.

## License

MIT — Made with 🐱 for Indonesian HR teams
