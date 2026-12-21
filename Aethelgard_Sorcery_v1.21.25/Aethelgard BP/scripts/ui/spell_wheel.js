import { BOUNDARY_MANA_PER_SECOND, SPELL_COST } from "../core/mana.js";
import { SKILL_NAMES } from "../core/skill_notifications.js";
import { playSoundFor } from "../core/spell_audio.js";
import { buildGuideForm, navigateGuide } from "./spell_guide.js";
import { ActionFormData, FormCancelationReason, uiManager } from "@minecraft/server-ui";
import { toggleSusanoSword, SUSANOO_COST } from "../skills/susano_sword.js";

// Hidden formatting prefix used by RP/ui/server_form.json to route this form
// to the custom radial wheel layout while remaining 100% invisible in text.
export const SPELL_WHEEL_TITLE_PREFIX = "§0§1§2§3§r";
export const SPELL_WHEEL_TITLE = SPELL_WHEEL_TITLE_PREFIX;

export const SPELL_WHEEL_SKILLS = Object.freeze([
    Object.freeze({
        id: 0,
        name: SKILL_NAMES.fireCharge,
        shortName: "Fire Charge",
        manaCost: SPELL_COST.fireCharge,
        icon: "textures/ui/skills/fire_charge"
    }),
    Object.freeze({
        id: 1,
        name: SKILL_NAMES.explosion,
        shortName: "Explosion",
        manaCost: SPELL_COST.explosion,
        icon: "textures/ui/skills/explosion"
    }),
    Object.freeze({
        id: 2,
        name: SKILL_NAMES.absoluteBoundary,
        shortName: "Boundary",
        manaCost: BOUNDARY_MANA_PER_SECOND,
        costLabel: BOUNDARY_MANA_PER_SECOND + " Mana/s",
        icon: "textures/ui/skills/absolute_boundary"
    }),
    Object.freeze({
        id: 3,
        name: SKILL_NAMES.solarBeam,
        shortName: "Solar Beam",
        manaCost: SPELL_COST.solarBeam,
        icon: "textures/ui/skills/solar_beam"
    }),
    Object.freeze({
        id: 4,
        name: SKILL_NAMES.echoesOfRuin,
        shortName: "Echoes",
        manaCost: SPELL_COST.echoesOfRuin,
        icon: "textures/ui/skills/echoes_of_ruin"
    }),
    Object.freeze({
        id: 5,
        name: SKILL_NAMES.amaterasu,
        shortName: "Amaterasu",
        manaCost: SPELL_COST.amaterasu,
        icon: "textures/ui/skills/amaterasu"
    }),
    Object.freeze({
        id: 6,
        name: SKILL_NAMES.chronosStasis,
        shortName: "Chronos",
        manaCost: 450,
        icon: "textures/ui/skills/chronos_stasis"
    }),
    Object.freeze({
        id: 7,
        name: SKILL_NAMES.gravitationPull,
        shortName: "Grav. Pull",
        manaCost: SPELL_COST.gravitationPull,
        icon: "textures/ui/skills/gravitation_pull"
    })
]);

const SUSANOO_INDEX = SPELL_WHEEL_SKILLS.length;
const CENTER_CLOSE_INDEX = SUSANOO_INDEX + 1;
const GUIDE_INDEX = CENTER_CLOSE_INDEX + 1;
const CENTER_CLOSE_ICON = "textures/ui/skills/wheel_core";
const MAX_BUSY_RETRIES = 3;
const BUSY_RETRY_TICKS = 2;
const CLOSE_GUARD_TICKS = 5;

function valid(entity) {
    try {
        return !!entity && (typeof entity.isValid === "function" ? entity.isValid() : entity.isValid !== false);
    } catch (e) {
        return false;
    }
}

function alive(player) {
    if (!valid(player)) return false;
    try {
        return (player.getComponent("minecraft:health")?.currentValue ?? 0) > 0;
    } catch (e) {
        return false;
    }
}

export function createSpellWheel({
    system,
    manaPool,
    activeCasting,
    playerActiveSkill,
    echoesOfRuin,
    chronosStasis,
    onSkillSelected = () => {}
}) {
    const openSessions = new Map();
    const closeGuardUntil = new Map();
    let sessionCounter = 0;

    function armCloseGuard(playerId) {
        try {
            closeGuardUntil.set(playerId, (system.currentTick || 0) + CLOSE_GUARD_TICKS);
        } catch (e) {}
    }

    function isInteractionBlocked(playerId) {
        if (openSessions.has(playerId)) return true;
        const untilTick = closeGuardUntil.get(playerId);
        if (untilTick === undefined) return false;
        if ((system.currentTick || 0) < untilTick) return true;
        closeGuardUntil.delete(playerId);
        return false;
    }

    function buildNodeLabel(skill) {
        return `§f${skill.shortName}\n§b${skill.costLabel ?? skill.manaCost + " Mana"}`;
    }

    function buildForm() {
        const form = new ActionFormData()
            .title(SPELL_WHEEL_TITLE);

        for (const skill of SPELL_WHEEL_SKILLS) {
            form.button(buildNodeLabel(skill), skill.icon);
        }

        form.button(`§f${SKILL_NAMES.susano}\n§b${SUSANOO_COST} Mana`, "textures/ui/skills/susano");
        form.button("§fSpell Wheel\n§7[✕ Close]", CENTER_CLOSE_ICON);
        form.button("§fInfo");
        return form;
    }

    function showSessionForm(player, session) {
        if (openSessions.get(player.id) !== session) return;
        if (!alive(player) || activeCasting.has(player.id) || player.dimension.id !== session.dimensionId) {
            openSessions.delete(player.id);
            return;
        }

        let form;
        try {
            form = session.page === "wheel" ? buildForm() : buildGuideForm(session, SPELL_WHEEL_SKILLS, SUSANOO_COST);
        } catch (e) {
            openSessions.delete(player.id);
            return;
        }

        form.show(player).then((response) => {
            if (openSessions.get(player.id) !== session) return;

            if (response.canceled) {
                const isBusy =
                    response.cancelationReason === FormCancelationReason.UserBusy ||
                    response.cancelationReason === "UserBusy";
                if (isBusy && session.retries < MAX_BUSY_RETRIES) {
                    session.retries++;
                    system.runTimeout(() => showSessionForm(player, session), BUSY_RETRY_TICKS);
                    return;
                }
                openSessions.delete(player.id);
                armCloseGuard(player.id);
                return;
            }

            const selection = response.selection;
            if (!Number.isInteger(selection) || !alive(player) || activeCasting.has(player.id) ||
                player.dimension.id !== session.dimensionId) {
                openSessions.delete(player.id);
                armCloseGuard(player.id);
                return;
            }
            if (session.page !== "wheel" || selection === GUIDE_INDEX) {
                if (session.page === "wheel") session.page = "guide";
                else navigateGuide(session, selection, player);
                session.retries = 0;
                system.runTimeout(() => showSessionForm(player, session), BUSY_RETRY_TICKS);
                return;
            }
            openSessions.delete(player.id);
            armCloseGuard(player.id);

            // Center Hub clicked -> close cleanly without altering equipped skill
            if (selection === CENTER_CLOSE_INDEX) {
                return;
            }

            if (selection === SUSANOO_INDEX) {
                toggleSusanoSword(player, manaPool);
                return;
            }

            if (selection >= 0 && selection < SPELL_WHEEL_SKILLS.length) {
                playerActiveSkill.set(player.id, selection);
                try { onSkillSelected(player, selection); } catch (e) {}
            }
        }).catch(() => {
            if (openSessions.get(player.id) === session) {
                openSessions.delete(player.id);
                armCloseGuard(player.id);
            }
        });
    }

    function open(player) {
        if (!alive(player) || activeCasting.has(player.id)) return false;
        if (isInteractionBlocked(player.id)) return false;

        const session = {
            id: ++sessionCounter,
            playerId: player.id,
            dimensionId: player.dimension.id,
            page: "wheel",
            language: player.getDynamicProperty("aethelgard:guide_language") === "en" ? "en" : "id",
            retries: 0
        };
        openSessions.set(player.id, session);

        playSoundFor(player, "random.click", { pitch: 1.35 });
        system.run(() => showSessionForm(player, session));
        return true;
    }

    function cancel(playerId, player = null) {
        closeGuardUntil.delete(playerId);
        const hadSession = openSessions.delete(playerId);
        if (hadSession && valid(player)) {
            try { uiManager.closeAllForms(player); } catch (e) {}
        }
        return hadSession;
    }

    return {
        open,
        cancel,
        isOpen: playerId => openSessions.has(playerId),
        isInteractionBlocked
    };
}
