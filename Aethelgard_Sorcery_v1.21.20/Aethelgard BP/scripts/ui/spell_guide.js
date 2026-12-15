import { ActionFormData } from "@minecraft/server-ui";
import { SPELL_COST } from "../core/mana.js";
import { SKILL_NAMES } from "../core/skill_notifications.js";
import { ECHO_CONFIG } from "../skills/echoes_of_ruin.js";
import { GRAVITATION_CONFIG } from "../skills/gravitation_pull.js";
import { CHRONOS_TIMELINE } from "../skills/chronos/chronos_cinematic.js";
import { TSUKUMO_INITIAL_RESERVE, TSUKUMO_NEEDLE_DAMAGE, TSUKUMO_STACK_SIZE, TSUKUMO_TOTAL_CAPACITY } from "../skills/susano_tsukumo.js";

const GUIDE_PREFIX = "§0§1§2§4§r";
const TOPICS = [
    {
        title: { id: "Mulai bermain", en: "Getting started" },
        icon: "textures/items/spell_catalyst",
        id: "Aktifkan Behavior Pack dan Resource Pack Aethelgard di dunia yang sama untuk membuka seluruh sihir dan sistem pertarungan.\n\n• Memperoleh Catalyst: Ambil Arcane Core Catalyst dari tab Peralatan di Creative atau gunakan /give @s arcane:spell_catalyst saat perintah aktif. Catalyst otomatis pindah ke slot hotbar paling kiri. Jika slot itu terisi, item di sana bertukar tempat dengan Catalyst. Setiap pemain hanya bisa membawa satu Catalyst. Catalyst terkunci di slot, tidak bisa dijatuhkan, dan tetap dibawa saat mati dan respawn.\n• Kontrol Spell Wheel: Pegang Catalyst, jongkok lalu tekan Gunakan sebelum 2 detik untuk membuka Spell Wheel (PC: klik kanan; layar sentuh: interaksi item). Tombol tengah menutup roda, dan tombol Info membuka panduan.\n• Sistem Target Terpusat: Aktif bagi pemilik Catalyst pada Echoes of Ruin, Amaterasu, Chronos Stasis, dan petir langkah ke-7 Susano'o — mengunci mob jahat, mob netral agresif, serta mob (termasuk pasif) atau pemain Survival/Adventure dengan Mark Target 10 detik (ikon reticle di atas kepala saat saling memberi damage; durasi ter-reset saat diserang lagi; mengecualikan diri sendiri, entitas mati, dan Creative/Spectator).",
        en: "Enable both the Aethelgard Behavior Pack and Resource Pack in the same world to unlock all spells and combat systems.\n\n• Obtaining the Catalyst: Take the Arcane Core Catalyst from Creative Equipment or run /give @s arcane:spell_catalyst with commands enabled. The Catalyst automatically moves to the leftmost hotbar slot, swapping places with any item already there. Each player can carry one Catalyst. It is slot-locked, cannot be dropped, and persists through death and respawn.\n• Spell Wheel Controls: Hold the Catalyst, sneak and press Use within 2 seconds to open the Spell Wheel (PC: right-click; touch: item interact). The center hub closes the wheel, and the Info button opens this guide.\n• Centralized Target System: Active for Catalyst owners across Echoes of Ruin, Amaterasu, Chronos Stasis, and Susano'o Step 7 lightning — targets hostile mobs, angry neutral mobs, and any mob (including passive) or Survival/Adventure player carrying a 10-second Mark Target (shown by an overhead rotating reticle upon mutual damage; timer resets on hit; excludes self, dead entities, and Creative/Spectator players)."
    },
    {
        title: { id: "Mana dan HUD", en: "Mana and HUD" },
        icon: "textures/ui/skills/wheel_core",
        id: "Mana menjadi sumber energi utama untuk merapal mantra dan mempertahankan sihir aktif dengan tampilan HUD yang konsisten.\n\n• Kapasitas & Pemulihan: Kapasitas maksimal 1.000 mana dan pulih 3 mana per detik saat bebas merapal. Pemulihan berhenti selama Lock, Absolute Boundary, Solar Beam, atau Chronos Stasis.\n• Mana Tak Terbatas: Pegang Catalyst di tangan utama sambil membawa Command Block di inventory untuk memperoleh mana tak terbatas.\n• Keterangan HUD: Angka sian = sisa mana • [Skill] = skill aktif • Saat senjata dipegang, D = sisa durabilitas pedang Susano'o dan T = cadangan Tsukumo • E & CS = sisa detik Echoes & Chronos • Bnd = Boundary aktif • Lock merah = sedang merapal • TP… / TP+ = mengisi / siap teleportasi.",
        en: "Mana fuels every spell cast and sustained magic effect with a consistent ActionBar HUD.\n\n• Capacity & Regeneration: Maximum capacity is 1,000 mana, regenerating 3 mana per second between casts. Regeneration pauses during Lock, Absolute Boundary, Solar Beam, and Chronos Stasis.\n• Unlimited Mana: Hold the Catalyst in your mainhand with any Command Block in your inventory to gain unlimited mana.\n• HUD Indicators: Cyan number = mana left • [Skill] = equipped skill • While holding the matching weapon, D = remaining Susano'o Sword durability and T = Tsukumo reserve • E & CS = seconds left on Echoes & Chronos • Bnd = Boundary active • Red Lock = casting • TP… / TP+ = charging / ready teleport."
    },
    {
        title: { id: "Teleportasi Astral", en: SKILL_NAMES.astralTeleport },
        icon: "textures/ui/skills/astral_teleport",
        id: "Perpindahan jarak jauh instan tanpa biaya mana (0 Mana) selama memegang Catalyst, Susano'o Sword, atau Tsukumo.\n\n• Aktivasi & Jangkauan: Arahkan pandangan hingga 100 blok, tahan jongkok selama 2 detik hingga HUD menampilkan TP+, lalu tekan Gunakan sambil tetap jongkok. Lepaskan jongkok untuk membatalkan pengisian.\n• Keamanan Pendaratan: Mantra menelusuri jalur pandang untuk mencari pijakan aman yang cukup ruang, menghindari blok berbahaya, dan memuat area tujuan sementara bila diperlukan.",
        en: "Instant long-range spatial movement at zero mana cost (0 Mana) while holding the Catalyst, Susano'o Sword, or Tsukumo.\n\n• Activation & Range: Aim up to 100 blocks away, hold sneak for 2 seconds until TP+ appears on the HUD, then press Use while still sneaking. Release sneak to cancel charging.\n• Safe Landing Check: Traces your line of sight to locate a clear, safe foothold, avoids hazardous blocks, and temporarily loads destination chunks if needed."
    },
    {
        skill: 0,
        id: "Tembakan sihir api cepat untuk menyerang target jarak jauh dengan konsumsi mana yang sangat hemat.\n\n• Aktivasi & Jangkauan: Arahkan bidikan lalu tekan Gunakan untuk meluncurkan proyektil api hingga 200 blok.\n• Damage & Efek: Memberi 6 damage ke target di titik benturan, membakar sasaran selama 5 detik, dan menyalakan api secara aman di permukaan blok.",
        en: "Rapid fire projectile spell designed for long-range poke at minimal mana cost.\n\n• Activation & Range: Aim and press Use to launch a fire projectile up to 200 blocks.\n• Damage & Effects: Deals 6 damage on impact, burns hit targets for 5 seconds, and safely ignites impacted surfaces."
    },
    {
        skill: 1,
        id: "Sihir penghancur pamungkas yang memanggil lingkaran sihir raksasa sebelum meledakkan seluruh area target.\n\n• Ritual & Penahanan: Bidik permukaan blok hingga 300 blok lalu tekan Gunakan. Selama rapalan 5 detik, lingkaran sihir mengitari perapal dan menahan target dalam radius 30 blok di titik bidik.\n• Ledakan & Dampak: Memberi 350 magic damage dalam radius 30 blok, menghancurkan medan lewat ledakan utama, 4 ledakan samping, dan sambaran petir, disertai guncangan layar, kobaran susulan, serta asap mengepul.",
        en: "Ultimate destruction magic that weaves massive magic circles before unleashing a catastrophic blast at the target point.\n\n• Ritual & Containment: Aim at a block surface within 300 blocks and press Use. During the 5-second incantation, magic circles surround the caster and pin targets within 30 blocks of the aim point.\n• Detonation & Impact: Deals 350 magic damage within 30 blocks, carves terrain via a primary blast, 4 side blasts, and lightning strikes, paired with screen shake, secondary fireballs, and rising smoke."
    },
    {
        skill: 2,
        id: "Medan pelindung aktif yang menjaga pengguna tetap aman dengan buff bertahan dan dorongan tolak di sekeliling tubuh.\n\n• Aktivasi & Konsumsi: Tekan Gunakan untuk menyalakan atau mematikan (toggle). Menyedot 1 mana setiap 0,2 detik (5 Mana/s) dan otomatis padam saat mana habis.\n• Buff & Medan Tolak: Memberi Regeneration III, Absorption IV, Fire Resistance, dan Resistance I selama aktif, sekaligus mendorong entitas keluar dari radius 3,5 blok (kecuali target yang dibekukan Chronos).",
        en: "Active defensive barrier that sustains the caster with protective buffs and repels nearby threats.\n\n• Activation & Drain: Press Use to toggle the barrier on or off. Drains 1 mana every 0.2 seconds (5 Mana/s) and deactivates automatically when mana runs out.\n• Buffs & Repulsion Field: Grants Regeneration III, Absorption IV, Fire Resistance, and Resistance I while pushing entities outside a 3.5-block radius (excluding Chronos-frozen entities)."
    },
    {
        skill: 3,
        id: "Sinar putih-emas mengikuti jalur partikel api. Kilatan berputar di pangkal dan pulsa cahaya melaju sepanjang sinar hingga ujungnya.\n\n• Pengisian & Penembakan: Tekan Gunakan untuk memunculkan lingkaran sihir (isi daya 2,5 detik), lalu arahkan sinar mengikuti bidikan selama 11 detik hingga 200 blok.\n• Damage & Kondisi: Setiap denyut 0,25 detik memberi 5 magic damage, knockback, api 5 detik, dan menyalakan api area 3×3 di titik benturan. Perapal terkena Slowness IV selama aktif namun tetap bisa berjalan dan melompat.",
        en: "A white-gold beam follows the flame particles. A rotating flash marks the muzzle and pulses of light race down the beam.\n\n• Charge & Firing: Press Use to summon the magic circle (2.5-second charge), then steer the continuous beam for 11 seconds up to 200 blocks.\n• Damage & Mobility: Pulses every 0.25 seconds deal 5 magic damage, knockback, 5 seconds of fire, and ignite a 3×3 patch on impact. Applies Slowness IV while allowing normal walking and jumping."
    },
    {
        skill: 4,
        id: `Memanggil tiga pendamping astral untuk mengawal dan menembaki ancaman di sekitar pengguna secara otomatis.\n\n• Aktivasi & Durasi: Tekan Gunakan untuk memanggil tiga pendamping selama 180 detik; tekan Gunakan lagi untuk menarik mereka lebih awal.\n• Penargetan & Serangan: Mengikuti sistem target terpusat dalam radius 32 blok (mob jahat, mob netral marah, atau mob pasif & pemain Survival/Adventure dengan Mark Target 10 detik). Pendamping bergantian menembakkan proyektil homing tiap 0,6 detik dengan ${String(ECHO_CONFIG.damage).replace(".", ",")} magic damage, api 5 detik, dan api di titik kena.`,
        en: `Summons three autonomous astral companions to orbit the caster and fire at nearby threats.\n\n• Activation & Duration: Press Use to summon three companions for 180 seconds; press Use again to dismiss them early.\n• Targeting & Attacks: Uses the centralized target system within 32 blocks (hostiles, angry neutrals, and passive mobs or Survival/Adventure players with a 10-second Mark Target). Companions alternate firing homing shots every 0.6 seconds dealing ${ECHO_CONFIG.damage} magic damage, 5s fire, and surface ignition.`
    },
    {
        skill: 5,
        id: "Kutukan api hitam abadi yang membakar sasaran terus-menerus dengan pengorbanan nyawa perapal saat aktivasi.\n\n• Risiko & Efek Perapal: Saat HP penuh, rapalan menyisakan setengah hati, menghapus hati Absorption, dan mengunci gerakan sementara dalam kabut merah. Blindness berlangsung 5 detik setelah rapalan selesai. Merapal dengan HP di bawah maksimum tetap menghabiskan mana dan membunuh perapal sebelum api hitam dilepas.\n• Penargetan & Api Hitam: Mengunci sasaran pada saat tombol ditekan hingga 100 blok sesuai sistem target terpusat ditambah mob atau pemain Survival/Adventure apa pun yang dibidik tepat di crosshair (mengecualikan diri sendiri, entitas mati, dan Creative/Spectator). Api hitam menetap hingga target mati, memberi Wither III dan 2 damage per detik.",
        en: "Inextinguishable black flame curse that burns locked targets relentlessly at a heavy vitality cost to the caster.\n\n• Caster Cost & Risk: Casting at full health leaves half a heart, clears Absorption, and temporarily locks movement in crimson fog. Blindness lasts 5 seconds after the cast. Casting below maximum health still spends the mana and kills the caster before the black flames are released.\n• Targeting & Black Flames: Locks targets on activation within 100 blocks via the centralized target system plus any living mob or Survival/Adventure player aimed at with your crosshair (excludes self, dead entities, and Creative/Spectator players). Persistent black flames inflict Wither III and 2 damage per second until death."
    },
    {
        skill: 6,
        id: `Sihir pengendali waktu yang membuka jam langit agung dan membekukan proyektil serta target di dalam domain.\n\n• Aktivasi & Durasi: Tekan Gunakan untuk memunculkan jam langit selama 1,2 detik lalu membekukan domain radius 32 blok hingga ${CHRONOS_TIMELINE.stasisDurationTicks / (20 * 60)} menit; tekan Gunakan lagi untuk melepas medan lebih awal. Memberi Speed II kepada perapal.\n• Proyektil & Target: Membekukan semua jenis proyektil di udara tanpa terkecuali (pukul proyektil beku untuk membelokkan arahnya; proyektil melesat lagi saat waktu berjalan). Mob dan pemain diseleksi lewat sistem target terpusat — target yang sudah dibekukan tetap berhenti sampai durasi stasis habis, sedangkan mob pasif dan pemain tanpa Mark Target tetap bebas bergerak.`,
        en: `Temporal domain magic that manifests a celestial horologium to suspend projectiles and hostile targets in time.\n\n• Activation & Duration: Press Use for a 1.2-second invocation before freezing a 32-block domain for up to ${CHRONOS_TIMELINE.stasisDurationTicks / (20 * 60)} minutes; press Use again to end stasis early. Grants Speed II to the caster.\n• Projectiles & Targets: Freezes all airborne projectiles unconditionally (punch frozen projectiles to redirect them; they resume velocity on release). Mobs and players are selected via the centralized target system — once frozen, targets remain stopped until stasis ends, while unmarked passive mobs and players remain free.`
    },
    {
        skill: 7,
        id: `Tarikan gravitasi tanpa damage yang mengumpulkan target bermark ke jarak pukul pengguna.\n\n• Aktivasi & Jangkauan: Pilih Gravitation Pull di Spell Wheel lalu tekan Gunakan. Menarik hanya target dengan Mark Target milikmu, dari semua arah dalam radius ${GRAVITATION_CONFIG.radius} blok. Musuh tanpa mark tidak ikut tertarik. Tidak memerlukan bidikan.\n• Dorongan Fisik: Berlangsung hingga ${GRAVITATION_CONFIG.durationTicks / 20} detik; target jauh mendapat dorongan lebih kuat dan target dekat direm menuju jarak sekitar ${GRAVITATION_CONFIG.stopDistance} blok. Tidak memakai teleportasi, ledakan, atau damage. Dinding tetap menghalangi; target beku Chronos dilewati. Target yang sudah sampai bebas bergerak dan menerima knockback serangan seperti biasa.\n• Mana & Visual: ${GRAVITATION_CONFIG.manaCost} mana per aktivasi. Jika tidak ada target yang memenuhi syarat, mana tidak terpakai. Cincin tanah menandai radius tarikan. Garis hisapan dan kubah mengerut ke inti ungu-hitam, disusul kilatan singkat. Absolute Boundary sementara melewatkan target tarikan selama skill aktif.`,
        en: `A non-damaging gravitational pull that gathers marked targets into the caster's melee range.\n\n• Activation & Range: Select Gravitation Pull in the Spell Wheel and press Use. Pulls only targets carrying YOUR Mark Target, in every direction within ${GRAVITATION_CONFIG.radius} blocks. Unmarked hostiles are excluded. No aiming required.\n• Physical Impulse: Lasts up to ${GRAVITATION_CONFIG.durationTicks / 20} seconds; distant targets receive a stronger push and nearby targets brake toward roughly ${GRAVITATION_CONFIG.stopDistance} blocks. No teleportation, explosions, or damage. Walls still block movement; Chronos-frozen targets are skipped. Once caught, targets move and receive attack knockback normally.\n• Mana & Visuals: ${GRAVITATION_CONFIG.manaCost} mana per cast. If there are no eligible targets, the spell costs no mana. A ground ring marks the pull radius. Suction streaks and a dome collapse into the violet-black core, followed by a short flash. Absolute Boundary temporarily exempts pulled targets while the skill is active.`
    },
    {
        title: { id: SKILL_NAMES.susano, en: SKILL_NAMES.susano },
        icon: "textures/ui/skills/susano",
        sword: true,
        id: `Kosongkan dua slot lalu pilih Susano'o di Spell Wheel untuk memanggil Susano'o Sword, Tsukumo, sekaligus memasang satu set penuh Susano'o Armor secara instan. Pilih lagi untuk menghilangkan (despawn) pedang, Tsukumo beserta cadangannya, dan seluruh zirah. Setiap pemanggilan selalu menciptakan pedang baru (durabilitas 384), ${TSUKUMO_TOTAL_CAPACITY} jarum Tsukumo baru, dan set zirah 100% baru.\n\n• Tsukumo memakai satu slot inventaris dengan ${TSUKUMO_STACK_SIZE} jarum aktif dan ${TSUKUMO_INITIAL_RESERVE} cadangan. Saat tumpukan habis, hingga ${TSUKUMO_STACK_SIZE} jarum diambil dari cadangan untuk mengisi slot yang sama, disertai kilatan chakra merah. Setiap jarum memberi ${TSUKUMO_NEEDLE_DAMAGE} attack damage dasar sebelum mitigasi target. Rentetan jarum tetap dihitung per benturan selama invulnerability frame. Ketuk Serang/Gunakan terus-menerus untuk 5 combo lemparan infinite loop (Crimson Flick → Reverse Cross Sweep → Phantom Whip-Spin → Twin-Stream Flurry → Crescent Cycle Release → kembali mulus ke Combo 1).\n• Susano'o Armor (2× Netherite + Enchant Terbaik): Helmet 814 • Chestplate 1.184 • Leggings 1.110 • Boots 962 (tahan api/lava & Enchantability 30). Memberi 40 Armor Defense, 24 Armor Toughness (50% reduksi damage tambahan), 80% Knockback Resistance, permukaan zirah merah menyala (emissive), dan aura chakra merah tipis. Memakai satu bagian zirah saja, termasuk helm, sudah menerangi sekitar.\n• Proteksi Peralatan Susano'o: Armor lama yang sedang dipakai otomatis dipindahkan ke inventory (atau dijatuhkan aman di kakimu jika penuh). Seluruh peralatan Susano'o tidak bisa di-craft, tidak bisa dijatuhkan atau disimpan ke peti, dan tetap terjaga saat mati maupun keluar-masuk dunia.\n• Susano'o Sword & Kombo: Menerangi sekitar saat dipegang, mencegah penghancuran blok di Creative maupun Survival, berhenti saat Lock, dan mendukung Teleportasi Astral. Ketuk Serang mengikuti irama ayunan:\n1–3 • 8 damage, 1 durabilitas per langkah. Diameter 9 / 9 / 14 blok.\n4–6 • 9 damage, api 3 detik, 1 durabilitas dan ${SPELL_COST.susanoFireCombo} mana per langkah. Diameter 14 / 14 / 28 blok. Sabit 4 dan 5 menyapu sisi berlawanan.\n7 • 2 durabilitas. Petir merah memberi 22 damage ke target valid dalam radius 15 blok, disusul dua petir bawaan (0,2 detik) dengan ledakan TNT dan guncangan layar.`,
        en: `Free two inventory slots, then select Susano'o on the Spell Wheel to summon the Susano'o Sword, Tsukumo, and automatically equip a full Susano'o Armor set. Select it again to despawn the sword, Tsukumo (and its reserve), and armor. Every summon generates a brand-new sword (384 durability), ${TSUKUMO_TOTAL_CAPACITY} fresh Tsukumo needles, and a 100% fresh armor set.\n\n• Tsukumo occupies one inventory slot with ${TSUKUMO_STACK_SIZE} active needles and ${TSUKUMO_INITIAL_RESERVE} in reserve. When the stack runs out, up to ${TSUKUMO_STACK_SIZE} needles refill the same slot from the reserve with a crimson flash. Each needle deals ${TSUKUMO_NEEDLE_DAMAGE} base attack damage before target mitigation. Rapid volleys are counted per hit during invulnerability frames. Keep tapping Attack/Use for a seamless 5-combo infinite loop (Crimson Flick → Reverse Cross Sweep → Phantom Whip-Spin → Twin-Stream Flurry → Crescent Cycle Release → flows seamlessly back into Combo 1).\n• Susano'o Armor (2× Netherite + Best Enchants): Helmet 814 • Chestplate 1,184 • Leggings 1,110 • Boots 962 (fire-resistant & Enchantability 30). Grants 40 Armor Defense, 24 Armor Toughness (50% extra damage mitigation), 80% Knockback Resistance, glowing crimson emissive armor plates, and a thin red chakra aura.\n• Equipment Protection: Previously worn armor is safely moved to your inventory (or dropped cleanly at your feet if full). Susano'o gear cannot be crafted, dropped, or placed into containers, and persists across death and rejoin.\n• Susano'o Sword & Combos: Illuminates your surroundings when held, prevents block breaking in Creative and Survival, stops during Lock, and supports Astral Teleport. Tap Attack in rhythm with the swings:\n1–3 • 8 damage, 1 durability per step. Diameters 9 / 9 / 14 blocks.\n4–6 • 9 damage, 3s fire, 1 durability and ${SPELL_COST.susanoFireCombo} mana per step. Diameters 14 / 14 / 28 blocks. Sweeps 4 and 5 strike opposite sides.\n7 • 2 durability. Red lightning deals 22 damage to valid targets within 15 blocks, followed by two native bolts (0.2s interval) with TNT-strength blasts and screen shake.`
    }
];

function topicTitle(topic, language, skills) {
    return topic.title?.[language] ?? skills[topic.skill].name;
}

export function buildGuideForm(session, skills, swordCost) {
    const language = session.language;
    const indonesia = language === "id";
    const wheelButton = indonesia ? "Kembali ke Spell Wheel" : "Back to Spell Wheel";
    const form = new ActionFormData();
    if (session.page === "guide") {
        form.title(GUIDE_PREFIX + (indonesia ? "Panduan Aethelgard" : "Aethelgard Guide"))
            .body(indonesia ? "Pilih topik untuk melihat kontrol dan statistik." : "Choose a topic for controls and stats.")
            .button(indonesia ? "English" : "Bahasa Indonesia")
            .button(wheelButton);
        for (const topic of TOPICS) {
            const title = topicTitle(topic, language, skills);
            const icon = topic.icon ?? skills[topic.skill]?.icon;
            if (icon) form.button(title, icon);
            else form.button(title);
        }
        return form;
    }
    const topic = TOPICS[session.topic];
    const skill = skills[topic.skill];
    const title = topicTitle(topic, language, skills);
    const cost = topic.sword ? swordCost + " Mana" : (skill?.costLabel ?? (skill && skill.manaCost + " Mana"));
    const stats = cost ? "§b" + cost + "§r\n\n" : "";
    return form.title(GUIDE_PREFIX + title).body(stats + topic[language])
        .button(indonesia ? "Daftar topik" : "All topics").button(wheelButton);
}

export function navigateGuide(session, selection, player) {
    if (session.page === "topic") {
        session.page = selection === 0 ? "guide" : "wheel";
    } else if (selection === 0) {
        session.language = session.language === "id" ? "en" : "id";
        player.setDynamicProperty("aethelgard:guide_language", session.language);
    } else if (selection === 1) {
        session.page = "wheel";
    } else {
        const topicIndex = selection - 2;
        if (topicIndex >= 0 && topicIndex < TOPICS.length) {
            session.topic = topicIndex;
            session.page = "topic";
        } else {
            session.page = "wheel";
        }
    }
}
