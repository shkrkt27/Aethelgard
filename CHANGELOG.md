# Catatan perubahan Aethelgard Sorcery

## v1.1.1

**Perubahan dari v1.0.0** mencakup penyeimbangan ulang biaya mana dan durasi mantra, pembaruan menyeluruh pada statistik dan enchantment set Susano'o, serta penyesuaian radius damage Explosion agar tepat sebesar kawah ledakan. Paket `Aethelgard_Sorcery_v1.1.1.mcaddon` berisi [Behavior Pack](https://github.com/shkrkt27/Aethelgard/tree/v1.1.1/aethelgard_bp) dan [Resource Pack](https://github.com/shkrkt27/Aethelgard/tree/v1.1.1/aethelgard_rp).

### Susano'o Armor & Pedang Susano'o

- **Susano'o Armor**:
  - Menghapus enchantment **Mending** dari seluruh 4 bagian armor (Helmet, Chestplate, Leggings, Boots) sambil mempertahankan seluruh enchantment lainnya (Protection IV, Unbreaking III, Thorns III, Respiration III, Aqua Affinity I, Swift Sneak III, Feather Falling IV, Depth Strider III, Soul Speed III), termasuk pembersihan otomatis `Mending` dari armor world save lama.
  - Memastikan performa penuh **2× lebih hebat dari fullset Netherite Armor**: durability `814 / 1184 / 1110 / 962` (total `4070`), armor defense `6 / 16 / 12 / 6` (total `40`), enchantability `30`, dan tahan api/lava (`fire_resistant`).
  - Memperluas mitigasi damage ekstra **12,5% per bagian (50% fullset = 2× ketahanan HP efektif)** ke seluruh jenis damage non-bypass (fisik, proyektil, ledakan, api, lava, magma, jatuh, petir, sihir, sonic boom, freeze, wither, drowning, dll.) tanpa batas minimum `2` dan tanpa floor `1` HP, dengan proteksi anti-duplikasi tick dan sinkronisasi kalkulasi fallback pada `Tsukumo`.
  - Memperbaiki **80% Knockback Resistance** (2× dari 40% Netherite) menggunakan snapshot velocity tepat di `beforeEvents.entityHurt`, cakupan `lightning` dan `charging`, serta peredaman vertikal tambahan.
- **Pedang Susano'o**:
  - Meningkatkan karakteristik dan statistik menjadi **2× Netherite Sword**: durability naik dari `384` menjadi **`4062`** (`2 × 2031`), base item damage **`16`**, enchantability **`30`**, serta tahan api/lava (`fire_resistant: true`).
  - Memasang 5 enchantment terbaik secara otomatis: **Sharpness V**, **Looting III**, **Unbreaking III**, **Fire Aspect II**, dan **Knockback II** (juga otomatis diterapkan ke pedang dari save lama).
  - Meningkatkan damage kombo ke base `18` (Stage 1–3) dan `20` (Stage 4–6) ditambah bonus Sharpness V Bedrock (`+6.25`), scaling potion Strength/Weakness, pembakaran 8 detik dari Fire Aspect II, hempasan Knockback II (menghormati pasif Safeguard), serta damage finisher badai petir Stage 7 naik dari `22` menjadi **`44`**.
  - Mengatur pengurangan durability pedang menjadi tepat **`3`** poin pada setiap serangan kombo (`SWORD_COMBO_WEAR = 3`).

### Penyeimbangan Mantra & UI

- **Chronos Stasis**: Durasi aktif diubah dari 5 menit (`6000` tick) menjadi **1 menit (`1200` tick)** dengan timer failsafe `chronos_dial` `65` detik; biaya mana diturunkan dari `450` menjadi **`350`** (dipusatkan di `SPELL_COST.chronosStasis`).
- **Amaterasu**: Mengambil tepat **9 hati (`18` HP)** dari perapal saat dirapal tanpa lagi mewajibkan HP penuh atau menghapus Absorption. Jika HP saat ini `≤ 9` hati, mana tetap terpakai dan perapal langsung mati.
- **Astral Teleport**: Membutuhkan **`30` mana** saat teleportasi berhasil dieksekusi (mana dikembalikan utuh jika tujuan tidak aman atau teleportasi batal).
- **Gravitation Pull**: Biaya mana diturunkan dari `70` menjadi **`50`**.
- **Explosion**: Radius damage dan penahanan ritual diperkecil dari `30` blok menjadi **`9.5` blok** agar tepat sebesar kawah ledakan (~18–19 blok diameter), sambaran petir susulan didekatkan ke dalam kawah (`±4`), dan ditambahkan guard `beforeEvents.entityHurt` agar ledakan vanilla serta petir tidak melukai entitas di luar radius kawah.
- **Spell Wheel & Panduan Aethelgard**: Seluruh tampilan biaya mana di Spell Wheel dan teks panduan dwibahasa (Indonesia & Inggris) diselaraskan dengan perubahan di atas.

### Versi dan integritas paket

- Versi kedua manifest (`aethelgard_bp` & `aethelgard_rp`), seluruh modul, dan dependensi RP dinaikkan dari `1.0.0` menjadi `1.1.1`.
- Dependensi skrip tetap `@minecraft/server` `2.8.0` dan `@minecraft/server-ui` `2.0.0`.
- Ukuran paket `Aethelgard_Sorcery_v1.1.1.mcaddon`: `4.791.626` byte.
- SHA-256 `Aethelgard_Sorcery_v1.1.1.mcaddon`
  `d26e24d90d9ad71c3883c122c2479783b0afc48b96913d773b0bc543edba8432`

---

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
