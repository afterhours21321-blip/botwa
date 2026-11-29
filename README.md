# Bot WA

Bot WhatsApp berbasis Baileys 6.7.24 dengan perintah modular dan antarmuka berbahasa Indonesia. Awalan bawaan: `.` dan `!`.

## Menjalankan

Dari direktori proyek, gunakan Node.js 22 LTS atau lebih baru:

```sh
npm ci
npm run check
npm test
npm start
```

Bot menggunakan sesi Baileys di `session/`. Untuk pemasangan baru, jalankan dari terminal interaktif dan pindai QR. Setelah `connection.open`, ada dua cara memakai bot dari ponsel dengan nomor yang ditautkan:

- **Chat kontak:** kirim `.menu` atau `.ping` ke kontak. Balasan muncul di chat tersebut dan dapat dibaca oleh kalian berdua. Pesan biasa yang kamu ketik tidak memicu balasan otomatis.
- **Kirim pesan ke diri sendiri (Anda):** kirim `tes` untuk mendapatkan balasan atau `.ping` untuk `Pong!`. Hanya kamu yang melihat balasannya.

Perintah masuk dari akun lain tetap bisa dipakai di DM atau grup. Perintah yang kamu kirim dari nomor bot ke grup tetap diabaikan.

Kirim `.panel` untuk melihat status dan pintasan chat. `.list` atau `.menu` membuka daftar kategori: `.list media` menampilkan semua perintah media, `.menu 2` membuka halaman kedua, dan `.menu audiosticker` menampilkan cara pakai. Gunakan `.list cari suara` (atau `!menu search suara`) untuk mencari nama, kategori dan deskripsi perintah. Hasil menampilkan izin yang diperlukan.

`npm run check` (atau `npm start -- --check`) memvalidasi konfigurasi, memuat modul perintah, menjalankan FFmpeg, dan memeriksa codec stiker suara secara lokal. Pemeriksaan ini tidak membuka sesi, membuat file data, atau menghubungi WhatsApp. Hasil sukses memuat `startup.check` dan jumlah perintah.

### Koneksi dan pemulihan

Di Railway, pasang volume layanan di `/data` dan set `BOT_SESSION_DIR=/data/session` serta `BOT_DATA_FILE=/data/bot.json`. Untuk menautkan tanpa terminal, set `BOT_PAIRING_PHONE` ke nomor WhatsApp bot (kode negara dan angka saja), lalu deploy. Masukkan `WhatsApp pairing code` terbaru dari **Deploy Logs** di WhatsApp → Perangkat tertaut → Tautkan perangkat → Tautkan dengan nomor telepon. Jangan bagikan kodenya. Setelah `connection.open`, variabel nomor boleh dihapus; sesi tetap di volume.

- Gangguan jaringan dicoba ulang dengan jeda bertambah hingga satu menit. Log `connection.retry` memuat kategori, nomor upaya (`count`), dan jeda (`ms`). `restartRequired` untuk proses pairing dicoba ulang dengan jeda awal lebih pendek.
- `connection.terminal.error`: periksa `result`. Untuk `connection_replaced`, pastikan hanya satu proses yang menggunakan sesi. Untuk `forbidden`, `logged_out`, `multidevice_mismatch`, atau `bad_session`, periksa akun/perangkat tertaut sebelum memulai kembali. Bot tidak melakukan logout atau menghapus sesi untuk pemulihan.
- `session_invalid` saat startup berarti file kredensial tidak bisa digunakan atau hilang dari direktori yang sudah berisi file. `session.save.error` berarti penulisan gagal. Hentikan instance lain, periksa izin dan ruang disk, lalu gunakan cadangan yang diketahui baik jika perlu. Jangan menimpa satu-satunya salinan.
- `BOT_SESSION_DIR` dapat memilih direktori sesi terpisah. Untuk pengujian gunakan direktori baru dan `BOT_DATA_FILE` terpisah di luar direktori sesi. Untuk produksi jalankan satu penulis per sesi dan per file data. `SIGINT`/`SIGTERM` membatalkan reconnect dan menutup soket tanpa melepas tautan perangkat.
- Antrean menerima hingga 48 pesan per pengirim per chat dan 512 secara keseluruhan. `queue.full` menandai pesan masuk yang tidak diterima saat penuh. Jika bot mendeteksi spam tetapi tidak bisa memverifikasi peran grup, bot menahan respons selama cooldown tanpa menghapus pesan atau anggota.

AI memakai `OPENAI_API_KEY` dari lingkungan proses. `OPENAI_MODEL` opsional, bawaan `gpt-4o-mini`. Atur variabel sebelum `npm start`. TTS Indonesia dan Inggris menggunakan eSpeak NG lokal dan FFmpeg bawaan tanpa kunci API.

### Balasan tertahan di “Waiting for this message”

Balasan teks memakai `sock.sendMessage` dengan kutipan pesan masuk. Pesan teks biasa dari bot dan balasan memakai serializer dan enkripsi Baileys yang sama; pesan yang diketik langsung dari ponsel memakai sesi perangkat tersebut. `command.done` hanya berarti panggilan kirim selesai, bukan tanda terima dari ponsel tujuan.

Patch Baileys 6.7.24 menyimpan daftar perangkat lengkap untuk tiap alamat, lalu memilih perangkat sesuai kebutuhan DM atau grup. Bot juga menyimpan salinan protobuf pesan keluar di RAM untuk `getMessage`: maksimal 256 pesan, 128 KiB per pesan, hingga satu jam. Retry memakai ID dan isi asli, termasuk kutipan atau rahasia polling. `outbound.lookup` dengan `hit` berarti isi tersedia; `miss` berarti tidak tersedia. Cache bertahan saat reconnect tetapi kosong setelah proses dimulai ulang.

Untuk verifikasi perangkat, jalankan `npm ci` agar patch terpasang, `npm run check`, lalu mulai ulang bot dengan sesi yang ada. Dari akun lain kirim `.menu` di DM, lalu `.ping` di grup yang berisi kedua akun. Periksa apakah ponsel penerima dapat membaca **balasan baru** beserta kutipannya; di DM periksa juga tanda terima pengiriman. Balasan lama sebelum perubahan tidak ada di cache baru. Jika masalah berlanjut, catat apakah terjadi di DM/grup, versi aplikasi penerima, asal pesan pembanding (ponsel atau socket), dan ada/tidaknya `outbound.lookup` pada saat kejadian.

## Foto atau animasi + MP3: `.audiosticker`

1. Ketik `.audiosticker`, lalu kirim **foto atau stiker tanpa suara** (statis maupun animasi) dalam 5 menit. GIF dan MP4 juga bisa dipilih. Untuk langsung memilih, balas media dengan `.audiosticker` atau gunakan perintah sebagai caption. Stiker yang sudah memiliki trek suara tidak dapat dipilih.
2. Dari akun dan chat yang sama, kirim MP3 sebagai audio atau dokumen dalam **5 menit**. `.audiosticker cancel` membatalkan pilihan foto.
3. Bot mengirim **satu stiker dengan durasi audio penuh**: MP3 tiga menit menghasilkan trek Ogg/Opus 3:00. Foto tetap diam. Untuk GIF, MP4, atau WebP animasi, hingga 10 detik pertama menjadi animasi 512 × 512 yang berulang. Suara berasal dari MP3 yang dipilih. Durasi audio minimum 0,25 detik, dengan batas 12 MiB untuk trek hasil konversi. Ketuk ikon suara untuk memutar. Jika klien membatasi pemutaran, balas stikernya dengan `.stickersound` untuk mendengar trek lengkap atau `.tovidimage` untuk menerima video MP4 dengan suara.

Untuk pratinjau pendek, gunakan `.audiosticker --split` saat memilih foto atau pada caption dokumen MP3. Bot membagi **hingga 30 detik pertama** secara merata menjadi maksimal tiga stiker foto berurutan, masing-masing dengan audionya sendiri (maksimal 10 detik). Misalnya, MP3 berdurasi 24 detik menjadi tiga stiker berdurasi 8 detik. Ketuk tiap stiker untuk memutar bagiannya.

Untuk satu langkah, balas foto dengan **dokumen MP3** dan isi caption `.audiosticker`. Sebaliknya, foto ber-caption `.audiosticker` juga bisa membalas MP3. Batasnya **12 MiB per lampiran**. Pesan suara Ogg tidak dianggap MP3. Jika media kutipan sudah tidak tersedia, kirim foto baru sebagai lampiran.

**Kompatibilitas beta:** fitur suara diluncurkan bertahap. [Android 2.26.47.1](https://wabetainfo.com/whatsapp-is-rolling-out-new-sound-sticker-messages-on-android/) dan [iOS 26.46.10.70](https://wabetainfo.com/whatsapp-is-rolling-out-sticker-messages-with-audio-on-ios/) termasuk versi yang dilaporkan kompatibel. Klien tanpa dukungan mungkin menampilkan pesan tidak didukung atau tidak bisa memutar audio.

Baileys 6.7.24 asli mengabaikan dua kolom protobuf ini. `npm ci` menerapkan patch lokal dari `patches/` melalui `postinstall`. Patch mengikuti [skema WhatsApp yang dipublikasikan di whatsmeow](https://github.com/tulir/whatsmeow/blob/18e9419c9c977e0c889179d3f1317e7af6b8b0ed/proto/waE2E/WAWebProtobufsE2E.proto#L2321-L2324) dan [struktur pesan yang diamati pada Baileys](https://github.com/WhiskeySockets/Baileys/issues/2932): `audioStickerMessage` (134) → `message` (1) → `stickerMessage` (26) → `audioMessage` (26). Keduanya diunggah terenkripsi dan dikirim dalam satu pesan. Uji perangkat: kirim ke chat beta, ketuk ikon suara, lalu balas stikernya dengan `.stickerinfo`.

Untuk pemeliharaan: `lib/sound-sticker.js` menghitung `streamingSidecar` dari byte audio terenkripsi yang benar-benar diunggah. [Referensi interoperabilitas Android](https://github.com/LLawli/wamux/pull/284) dan [implementasi referensi sidecar](https://github.com/oxidezap/whatsapp-rust/blob/c03cb783/wacore/src/upload.rs) mendokumentasikan jalur ini. Saat memperbarui Baileys, periksa dukungan bawaannya sebelum mengganti patch.

## Perintah

| Kategori | Perintah dan contoh |
| --- | --- |
| Umum | `.panel`, `.list`, `.menu <halaman/kategori/perintah>`, `.info`, `.ping` |
| Grup | `.groupinfo`, `.members`, `.mentionall Rapat dimulai`, `.poll Makan di mana? \| Kantin \| Taman` |
| Moderasi | `.antispam status`, `.antispam set stickers 4`, `.antispam set action delete`, `.antispam on` / `.antispam off` |
| Sambutan | `.welcome on Halo {user}, selamat datang di {group}!`, `.goodbye on Sampai jumpa, {user}!`; gunakan `off` atau `status` untuk masing-masing |
| Otomatisasi | `.autoreply add jam buka \| Kami buka pukul 09.00.`, `.autoreact add selamat \| 🎉`. `list` menampilkan aturan, `del <kata>` menghapusnya, `add` pada kata yang sama memperbaruinya. |
| Stiker | `.sticker` sebagai caption atau balasan ke foto, GIF, atau MP4; `.toimg` mengambil gambar; `.tovidimage` mengubah stiker menjadi MP4 dengan laju bingkai tetap mengikuti tempo aslinya (satu putaran untuk WebP tanpa suara, atau sepanjang trek audio); `.audiosticker` membuat stiker suara; `.stickerinfo` melihat jenis, ukuran dan durasi audio; `.stickersound` mengambil trek dari stiker suara yang dibalas; `.brat Halo`; `.bratvid Halo` |
| Info MP3 | Balas MP3 dengan `.mp3info` atau gunakan sebagai caption pada dokumen MP3 untuk melihat durasi dan ukuran file. |
| Unduhan | `.download https://commons.wikimedia.org/wiki/File:Example.jpg`. Mendukung halaman `File:` Wikimedia Commons, tautan langsung `upload.wikimedia.org/wikipedia/commons/`, dan file `archive.org/download/…`. Format: JPG, PNG, GIF, WebP, MP4, MP3; hingga 12 MiB. GIF dan WebP dikirim sebagai dokumen agar file asli tetap utuh. |
| Asisten | `.tts Selamat pagi`, `.tts --en Good morning`, atau balas teks/caption dengan `.tts`; `.ai Apa itu fotosintesis?`, `.ai reset` |
| Pengingat | `.remind 15m Minum air`, `.remind list`, `.remind move <id> 30m`, `.remind cancel <id>`. Pindah jadwal dihitung dari sekarang dan ID tetap sama. Satuan: `s`, `m`, `h`, `d`; 1 detik–30 hari. Daftar dan perubahan khusus pembuatnya di chat asal. |
| AFK | `.afk Sedang rapat`, `.back`. Bot memberi tahu orang yang menandai atau membalas pengguna AFK di grup. Pesan baru pengguna juga mengakhiri AFK. |
| Permainan | `.guess` lalu `.guess 50`; `.trivia` lalu `.trivia B`; `.rps gunting` (juga menerima `rock`, `paper`, `scissors`). Sesi tebak angka dan trivia berlaku 5 menit per pemain per chat. |
| Pilihan acak | `.pilih Nasi goreng \| Bakso \| Soto` memilih satu dari 2–12 opsi, di chat pribadi maupun grup. |

Polling menggunakan pilihan interaktif WhatsApp: 2–12 opsi berbeda, satu suara per orang. `.sticker` menerima foto, GIF, MP4, WebP statis/animasi, atau satu emoji (misalnya `.sticker 😎`). Stiker WebP berukuran 512 × 512: hingga 100 KiB untuk gambar dan 500 KiB untuk animasi. Konversi animasi biasa memakai maksimal 10 detik. `.toimg` mengambil bingkai pertama.

Setiap hasil `.sticker`, `.brat`, `.bratvid`, dan `.audiosticker` disertai satu balasan teks `made by Ryuu` yang mengutip stiker terakhir yang terkirim. Satu rangkaian `--split` mendapat satu balasan. Pada Baileys 6.7.24, `StickerMessage` tidak memiliki `caption`; `accessibilityLabel` adalah keterangan aksesibilitas, sedangkan `caption` pada `StickerPackMessage` berlaku untuk paket. Kredit tidak mengubah gambar, bingkai animasi, atau audio.

## Pengaturan grup

- Anti-spam aktif dengan tindakan awal `warn`. Batas bawaan per pengirim: **12 pesan, 6 perintah, atau 4 stiker dalam 10 detik**. Jika salah satu batas terlampaui, bot menjalankan tindakan sekali lalu mengabaikan pesan pengirim selama 30 detik. Admin grup dikecualikan dari moderasi otomatis.
- Di chat pribadi, batas dan jeda memakai nilai `antiSpam` di `config.js`. Bot hanya memberi peringatan dan menghentikan respons selama jeda.
- `.antispam set <opsi> <nilai>` menerima `flood`, `commands`, `stickers` (2–100), `window` (1–120 detik), `cooldown` (1–3600 detik), atau `action` (`warn`, `delete`, `kick`). `delete` menghapus pesan pemicu. Untuk `delete` dan `kick`, bot harus menjadi admin; jika tidak, bot memberi peringatan.
- Hanya admin grup dapat mengubah pengaturan grup atau menggunakan `.mentionall`. Sambutan dan perpisahan awalnya nonaktif. `{user}` membuat mention asli, `{group}` memakai nama grup.
- Aturan kata kunci berlaku per chat, maksimal 20 balasan dan 20 reaksi. Pencocokan frasa literal mengabaikan kapitalisasi dengan batas kata. Aturan pertama yang cocok per jenis dijalankan; tiap jenis memiliki jeda 5 detik per pengirim. Di chat pribadi, pengguna dapat mengatur aturannya sendiri.
- Jeda penggunaan perintah terpisah dari anti-spam, berlaku per perintah, pengirim, dan chat. Ubah nilai bawaan melalui `cooldownSeconds` di `config.js`; perintah berat dan `.mentionall` memiliki jeda sendiri.

## Data, log, dan pengujian

`data/bot.json` menyimpan konfigurasi chat, status AFK, serta pengingat melalui penulisan atomik. Gunakan `BOT_DATA_FILE` untuk memilih lokasi lain. Jalankan satu proses bot per file data. Pengingat yang jatuh tempo saat bot mati dikirim setelah tersambung kembali. Pengiriman yang gagal dicoba ulang dengan jeda bertambah dan ID pesan yang sama.

**Cadangan data aplikasi:** buat direktori `backups/` terlebih dahulu, lalu jalankan `npm run backup -- backups/bot-2026-11-29.json`. Pilih nama tujuan baru setiap kali. Perintah membaca satu snapshot tersimpan, memeriksa skemanya, lalu menerbitkan salinan yang sudah ditulis penuh tanpa menimpa file lain. Direktori tujuan harus mendukung hard link (misalnya NTFS/ext4). Cadangan berisi teks pengingat, pengaturan dan identitas terkait; simpan secara privat. Perintah ini tidak menyertakan kunci atau sesi WhatsApp.

**Pemulihan:** hentikan proses penulis, simpan file lama, salin snapshot ke **file data baru**, lalu arahkan `BOT_DATA_FILE` ke salinan itu. Cadangan dapat diuji tanpa membuka koneksi: gunakan snapshot sebagai `BOT_DATA_FILE` dan jalankan perintah backup ke nama baru. Saat bot dijalankan, pengingat lama yang sudah jatuh tempo akan diproses. Untuk cadangan sesi gunakan salinan direktori pribadi terpisah saat bot berhenti; jangan menjalankan dua proses dari identitas yang sama.

Setelah WhatsApp menerima pengiriman menurut socket, kegagalan menyimpan hasilnya dicoba ulang tanpa mengirim lagi selama proses yang sama. Jika proses mati antara pengiriman dan penyimpanan, pengingat dapat dicoba ulang dengan ID pesan yang sama. `ms` mengukur waktu eksekusi perintah dan `waitMs` waktu menunggu antrean. Audit per perintah, pengukuran dan batas verifikasi: [engineering review](docs/phase-2-review.md).

Konteks AI bersifat sementara per pengguna dan chat (tiga pertukaran terakhir, kedaluwarsa setelah 10 menit). Hanya pertanyaan `.ai` dan konteks tersebut dikirim ke OpenAI. Pilihan foto dan sesi permainan juga bersifat sementara. File kerja konversi dihapus setelah selesai. Log aplikasi memuat nama perintah, jenis chat, hasil, dan waktu proses; isi pesan, identitas kontak, URL media, dan kunci sesi tidak dicatat.

`npm test` menjalankan pengujian dengan socket simulasi dan penyimpanan sementara, termasuk restart, batas spam, izin admin, payload polling Baileys, serta konversi media asli menggunakan Sharp dan FFmpeg. Modul di `commands/` tetap memakai kontrak `execute(sock, msg, args, context)`; satu file dapat mengekspor satu perintah atau beberapa perintah terkait.
