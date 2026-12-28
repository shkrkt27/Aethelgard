# Catatan perubahan Aethelgard Sorcery

## v1.0.0 [optimized]

**Perubahan dari v1.21.34** mencakup pengurangan kerja skrip per tick, penataan ulang kode dan kompresi aset. Paket `Aethelgard_Sorcery_v1.0.0.mcaddon` berisi [Behavior Pack](https://github.com/shkrkt27/Aethelgard/tree/v1.0.0/aethelgard_bp) dan [Resource Pack](https://github.com/shkrkt27/Aethelgard/tree/v1.0.0/aethelgard_rp).

> [!IMPORTANT]
> Cadangkan dunia sebelum mengimpor. Kedua pack memakai UUID lama dengan nomor versi lebih rendah. Jika v1.21.34 masih terpasang, [Bedrock dapat mengabaikan impor v1.0.0](https://learn.microsoft.com/en-us/minecraft/creator/reference/content/addonsreference/packmanifest?view=minecraft-bedrock-stable). Gunakan lingkungan yang belum memasang versi lama dan pastikan BP serta RP yang aktif sama-sama v1.0.0.

### Behavior Pack

- Tiga interval rutin digabung menjadi satu. Cahaya Susano tetap diperbarui setiap empat tick. Solar Beam menjalankan interval tersendiri selama aktif.
- Catalyst, armor Susano, jarum Tsukumo dan pemeriksaan blok perintah berbagi satu pemindaian inventaris. Tujuh subsistem memakai indeks pemain yang sama setiap tick.
- HUD langsung mengirim perubahan dan menyegarkan teks yang tetap sama setiap 10 tick.
- Solar Beam melewati kelompok sampel yang kosong. Chronos Stasis memakai ulang hasil pencarian dan Echoes of Ruin memilih sasaran tanpa mengurutkan seluruh daftar.
- Penanganan item jatuh disatukan. Pembersihan efek sementara, penanda sasaran dan status pemain diperbarui untuk kematian, perpindahan dimensi dan keluar dari dunia.
- Logika Solar Beam dipisahkan dari `main.js`. Utilitas entitas, vektor dan inventaris dipusatkan di `scripts/core/`. Kode tanpa pemanggil serta pesan debug dihapus.

### Resource Pack

- Perhitungan Molang berulang disederhanakan. Sebanyak 847 keyframe di bagian animasi yang bernilai konstan dihapus. Hasil interpolasi pada 16.235 titik yang diuji sama dengan v1.21.34.
- Referensi geometri Catalyst diperbaiki agar model tetap tersembunyi. Tekstur Feixiao yang identik disatukan dan 71 PNG dikompresi ulang tanpa mengubah piksel.
- Seluruh 74 definisi partikel, 113 animasi, 25 geometri dan 56 berkas audio dipertahankan. Ukuran paket turun dari 5.015.358 menjadi 4.782.659 byte.

### Hasil pengujian di luar Minecraft

Semua 35 skenario simulasi lulus. Tabel menunjukkan jumlah panggilan skrip dalam simulasi dengan kondisi yang sama.

| Skenario | Panggilan | v1.21.34 | v1.0.0 |
| --- | --- | ---: | ---: |
| 4 pemain diam dengan Catalyst selama 200 tick | `getItem` | 116.800 | 960 |
| 4 pemain dalam kondisi yang sama | Pengiriman HUD | 800 | 80 |
| Solar Beam jarak penuh selama 282 tick | `getEntities` | 2.299 | 673 |
| Solar Beam dalam kondisi yang sama | Emisi partikel / damage / suara | 88.608 / 44 / 27 | 88.608 / 44 / 27 |

Pengujian langsung di Bedrock masih diperlukan untuk mengukur TPS, FPS dan penggunaan memori. Periksa juga tampilan HUD, ayunan saat memukul blok dan dorongan Solar Beam. Solar Beam masih memakai pemanggilan knockback dari v1.21.34 yang berbeda dari [bentuk API saat ini](https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/entity?view=minecraft-bedrock-stable#applyknockback).

### Versi dan integritas paket

- Versi kedua manifest, seluruh modul dan dependensi RP menjadi `1.0.0`. Dependensi skrip tetap `@minecraft/server` 2.8.0 dan `@minecraft/server-ui` 2.0.0.
- Arsip v1.21.25 dan v1.21.27 dihapus dari `main`. Arsip v1.21.28 dan v1.21.34 tetap tersedia.
- SHA-256 `Aethelgard_Sorcery_v1.0.0.mcaddon`
  `f2af1f2cff91cea40012d31c2ee57f0c91948a3b8f0bf58e422666480db6b44c`
