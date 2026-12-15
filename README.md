# Aethelgard Sorcery

Add-on Minecraft Bedrock dengan Behavior Pack (BP) dan Resource Pack (RP).

## Pengembangan dan kredit

Aethelgard Sorcery dikembangkan dengan kontribusi AI yang substansial pada kode dan aset mod.

- [Shidouuy](https://github.com/shkrkt27) menggagas proyek, mengarahkan pengembangan, dan menguji mod di Minecraft Bedrock.
- [Gemini](https://github.com/gemini-code-assist) turut mengembangkan mod.
- [OpenAI Codex](https://github.com/codex) mengembangkan efek visual dan suara Gravitation Pull, ikon skill di Spell Wheel dan panduan, serta format notifikasi skill.

## Versi 1.21.10 — Gravitation Pull

- Pilih **Grav. Pull** di Spell Wheel, lalu gunakan Arcane Core Catalyst.
- Menarik target dengan **Mark Target milik pengguna** dalam radius **20 blok** dari segala arah. Musuh tanpa mark tidak ikut ditarik. Mark dibuat oleh sistem pertarungan yang sudah ada, berlaku 10 detik setelah saling memberi damage.
- Biaya **100 mana**, durasi maksimal **36 tick / 1,8 detik**. Aktivasi tanpa target yang memenuhi syarat tidak memakai mana.
- Memakai impulse fisik, tanpa teleportasi, damage langsung, atau ledakan. Dorongan lebih kuat saat jauh, melambat dan mengerem sekitar **1,8 blok** dari pengguna. Setelah sampai, target bebas bergerak dan menerima knockback serangan seperti biasa.
- Medan mengikuti posisi pengguna selama target mendekat. Dinding tetap menghalangi, target yang keluar radius atau kehilangan mark dilepas, dan target beku Chronos dilewati. Satu target hanya ditarik oleh satu perapal pada satu waktu.
- Absolute Boundary sementara melewatkan target tarikan milik pengguna selama skill aktif. Setelahnya Boundary kembali bekerja seperti biasa.
- Partikel vanilla `minecraft:white_smoke_particle` mengalir dari tepi area dan dari target menuju pengguna. Saat skill berhasil dirapal, suara tarikan napas Breeze bernada rendah menyertai bunyi beacon. Ikon memakai Ender Pearl bawaan Minecraft.

Pengaturan tarikan ada di `Aethelgard BP/scripts/skills/gravitation_pull.js` (`GRAVITATION_CONFIG`). Biaya mana ada di `Aethelgard BP/scripts/core/mana.js`.

## Memasang pada Bedrock Launcher Linux (Flatpak)

Tutup Minecraft. Dari direktori proyek, salin kedua pack:

```bash
tujuan="$HOME/.var/app/io.mrarm.mcpelauncher/data/mcpelauncher/games/com.mojang"
cp -r 'Aethelgard BP' "$tujuan/behavior_packs/"
cp -r 'Aethelgard RP' "$tujuan/resource_packs/"
```

Buka Minecraft dan aktifkan **Aethelgard Sorcery** di **Behavior Packs** serta **Resource Packs** pada pengaturan world uji. Header pack menampilkan versi add-on **1.21.10**. Manifest membutuhkan Script API `@minecraft/server` **2.8.0** dan `@minecraft/server-ui` **2.0.0** pada versi game yang digunakan.

Dengan perintah aktif, ambil Catalyst:

```mcfunction
/give @s arcane:spell_catalyst
```

Pegang Catalyst, jongkok dan tekan Gunakan sebelum 2 detik untuk membuka roda. Pilih **Grav. Pull**, lepaskan jongkok, lalu tekan Gunakan untuk menarik.

## Memverifikasi dan membungkus

Tidak memerlukan instalasi dependensi npm. Jalankan dengan Node.js 24+ dan Python 3:

```bash
node --experimental-vm-modules --test --test-isolation=none tests/*.test.mjs
python3 tools/package_addon.py
```

Nama paket hasilnya `Aethelgard_Sorcery_v1.21.10.mcaddon`. Skrip memeriksa versi kedua manifest dan dependensi, integritas ZIP, dan kesamaan isi setiap file dengan sumber. Paket hanya berisi BP dan RP. Versi lama tetap disimpan.

Tes memakai API Bedrock tiruan dan simulasi gerak, mencakup seleksi mark asli, jarak 20 blok, dorongan/pengereman, hambatan gerak, tabrakan, lifecycle pemain, mana, Chronos, Boundary, HUD, roda, dan panduan dua bahasa. Tes ini tidak menjalankan mesin Minecraft atau merender partikel/UI di dalam game.

Untuk pengujian di Minecraft, gunakan world Creative dengan kedua pack aktif. Tandai beberapa mob dengan memukulnya, lalu coba jarak 2, 10, dan 20 blok dari depan, belakang, dan samping sebelum mark habis. Pastikan mob tanpa mark dan target di luar 20 blok tidak bergerak akibat skill. Mob bermark mendekat tanpa kehilangan HP akibat skill, berhenti sebelum melewati pengguna, dan tertahan oleh dinding. Cek juga arah aliran asap putih. Ulangi dengan pemain Survival/Adventure dan target beku Chronos. Coba roda serta halaman Info dan pastikan Susano'o dan tombol tutup masih berfungsi. Fisika dunia, AI, knockback resistance, medan, dan gerakan pemain dapat memengaruhi hasil di game.
