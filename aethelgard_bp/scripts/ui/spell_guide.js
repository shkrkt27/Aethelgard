import { ActionFormData } from "@minecraft/server-ui";
import { SPELL_COST } from "../core/mana.js";
import { SKILL_NAMES } from "../core/skill_notifications.js";
import { FIRE_CHARGE_CONFIG } from "../skills/fire_charge.js";

const GUIDE_PREFIX = "§0§1§2§4§r";
const TOPICS = [
    {
        title: { id: "Mulai bermain", en: "Getting started" },
        icon: "textures/items/spell_catalyst",
        id: "Aktifkan kedua pack Aethelgard di dunia yang sama. Ambil Arcane Core Catalyst dari tab Peralatan di Creative atau pakai /give @s arcane:spell_catalyst jika perintah aktif. Catalyst menempati slot pertama di hotbar.\n\nSambil memegang Catalyst, jongkok lalu tekan Gunakan sebelum dua detik untuk membuka Spell Wheel. Pilih mantra, lalu tekan Gunakan sambil berdiri untuk merapal.",
        en: "Enable both Aethelgard packs in the same world. Get the Arcane Core Catalyst from the Creative Equipment tab or use /give @s arcane:spell_catalyst if commands are enabled. The Catalyst occupies the first hotbar slot.\n\nHold the Catalyst, crouch, then press Use within two seconds to open the Spell Wheel. Select a spell and press Use while standing to cast."
    },
    {
        title: { id: "Mana dan target", en: "Mana and targets" },
        icon: "textures/ui/skills/wheel_core",
        id: "HUD menampilkan sisa mana dan mantra terpilih. Saat bebas merapal, mana pulih 3 poin per detik hingga 1.000.\n\nSaat kamu memberi atau menerima damage, lawan mendapat Mark Target selama 10 detik. Cari ikon di atas kepalanya. Beberapa mantra memakai tanda ini untuk memilih sasaran.",
        en: "The HUD shows your mana and selected spell. Between casts, mana regenerates by 3 per second up to 1,000.\n\nDealing or taking damage marks the other fighter for 10 seconds. Look for the icon above their head. Several spells use this mark to select targets."
    },
    {
        title: { id: "Teleportasi Astral", en: SKILL_NAMES.astralTeleport },
        icon: "textures/ui/skills/astral_teleport",
        manaCost: SPELL_COST.astralTeleport,
        id: `Pegang Catalyst, Susano'o Sword, atau Tsukumo. Bidik tujuan, tahan jongkok hingga HUD menampilkan TP+ (dua detik), lalu tekan Gunakan. Teleportasi membutuhkan ${SPELL_COST.astralTeleport} mana saat dieksekusi. Jika teleportasi ke atas dan tiba di udara, Slow Falling bertahan hingga kamu mendarat.`,
        en: `Hold the Catalyst, Susano'o Sword, or Tsukumo. Aim, crouch until the HUD shows TP+ (two seconds), then press Use. Teleporting costs ${SPELL_COST.astralTeleport} mana when executed. If you teleport upwards into open air, Slow Falling lasts until you land.`
    },
    {
        skill: 0,
        id: `Bidik dan tekan Gunakan untuk menembakkan bola api. Benturan memberi ${FIRE_CHARGE_CONFIG.DAMAGE} damage dan membakar target.`,
        en: `Aim and press Use to launch a fireball. A hit deals ${FIRE_CHARGE_CONFIG.DAMAGE} damage and sets the target on fire.`
    },
    {
        skill: 1,
        id: "Bidik permukaan blok lalu tekan Gunakan. Setelah rapalan lima detik, ledakan melukai musuh dan menghancurkan blok di sekitar titik bidik.",
        en: "Aim at a block surface and press Use. After a five-second cast, the explosion damages enemies and breaks blocks around the impact point."
    },
    {
        skill: 2,
        id: "Tekan Gunakan untuk mengaktifkan atau mematikan medan. Medan menahan proyektil dan ancaman di sekitar kamu serta memberi buff pertahanan, termasuk Health Boost V. Medan padam saat mana habis.",
        en: "Press Use to toggle the field. It stops nearby projectiles and threats and grants defensive buffs, including Health Boost V. The field ends when mana runs out."
    },
    {
        skill: 3,
        id: "Tekan Gunakan untuk mengisi daya selama 2,5 detik. Arahkan bidikan selama sinar menembak untuk melukai dan membakar sasaran. Gerakan kamu melambat selama merapal.",
        en: "Press Use to charge for 2.5 seconds. Steer the beam as it fires to damage and burn targets. You move more slowly during the cast."
    },
    {
        skill: 4,
        id: "Panggil tiga pendamping yang menembaki musuh di sekitarmu selama tiga menit. Tekan Gunakan lagi untuk membubarkan mereka.",
        en: "Summon three companions that shoot nearby enemies for three minutes. Press Use again to dismiss them."
    },
    {
        skill: 5,
        id: "Mengorbankan 9 hati untuk merapal. Api hitam membakar target hingga mati. Jika sisa HP 9 hati atau kurang, mana tetap terpakai dan perapal langsung mati.",
        en: "Costs 9 hearts to cast. The black flames burn targets until they die. Casting with 9 hearts or less spends the mana and kills the caster."
    },
    {
        skill: 6,
        id: "Bekukan musuh serta proyektil seperti panah dan trisula di sekitar titik rapalan selama 1 menit. Tekan Gunakan lagi untuk mengakhiri stasis lebih awal.",
        en: "Freeze enemies and projectiles such as arrows and tridents around the casting point for 1 minute. Press Use again to end stasis early."
    },
    {
        skill: 7,
        id: "Tekan Gunakan untuk menarik target yang membawa Mark Target milikmu ke jarak pukul. Kamu bisa bergerak dan menyerang selama tarikan.",
        en: "Press Use to pull targets with your Mark Target into melee range. You can move and attack during the pull."
    },
    {
        title: { id: SKILL_NAMES.susano, en: SKILL_NAMES.susano },
        icon: "textures/ui/skills/susano",
        sword: true,
        id: "Kosongkan dua slot inventaris, lalu pilih Susano'o di Spell Wheel untuk memanggil pedang, zirah, dan Tsukumo. Ketuk Serang mengikuti irama ayunan untuk merangkai kombo pedang. Serang atau Gunakan dengan Tsukumo untuk melempar jarum yang otomatis terisi dari cadangan. Pilih Susano'o lagi untuk melepas set.",
        en: "Free two inventory slots, then select Susano'o on the Spell Wheel to summon the sword, armor, and Tsukumo. Time your Attack presses with the sword swings to chain combos. Attack or Use with Tsukumo to throw needles, which refill from the reserve. Select Susano'o again to dismiss the set."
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
            .body(indonesia ? "Pilih topik untuk melihat cara bermain." : "Choose a topic to learn how to play.")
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
    const cost = topic.sword
        ? swordCost + " Mana"
        : topic.manaCost !== undefined
          ? topic.manaCost + " Mana"
          : (skill?.costLabel ?? (skill && skill.manaCost + " Mana"));
    const stats = cost ? "§b" + cost + "§r\n\n" : "";
    return form
        .title(GUIDE_PREFIX + title)
        .body(stats + topic[language])
        .button(indonesia ? "Daftar topik" : "All topics")
        .button(wheelButton);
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
