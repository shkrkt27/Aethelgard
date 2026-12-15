import { enforceSusanoLock, SUSANO_FX, updateSusanoCombos, updateSusanoGrip } from "./skills/susano_sword.js";
import { enforceSusanoArmorProtection } from "./skills/susano_armor.js";
import {
    cleanTsukumoOrphans,
    enforceTsukumoInventory,
    enforceTsukumoLock,
    getTsukumoReserve,
    SUSANO_TSUKUMO,
    TSUKUMO_FX_ID,
    TSUKUMO_NEEDLE_ID,
    updateTsukumo,
    updateTsukumoGrip
} from "./skills/susano_tsukumo.js";
import { world, system, MolangVariableMap } from "@minecraft/server";
import { activeCasting } from "./core/active_casting.js";
import { CATALYST_ID, enforceCatalyst, SOULBOUND_TAG } from "./core/catalyst.js";
import { createEchoesOfRuin, ECHO_ENTITY_ID } from "./skills/echoes_of_ruin.js";
import { createExplosion } from "./skills/explosion.js";
import { igniteFireSafe } from "./core/fire_impact.js";
import { manaPool, SPELL_COST } from "./core/mana.js";
import { notifyInsufficientMana, notifySkill, SKILL_NAMES } from "./core/skill_notifications.js";
import { applySkillMeleeHit } from "./core/melee_damage.js";
import { SUSANO_SWORD, getSusanoDurability } from "./core/susano_durability.js";
import { SUSANO_LIGHT } from "./core/susano_light.js";
import { createAmaterasu } from "./skills/amaterasu/amaterasu.js";
import { createSafeTeleport } from "./core/safe_teleport.js";
import { createChronosStasis, CHRONOS_DIAL_ID } from "./skills/chronos/chronos_stasis.js";
import { createSpellWheel, SPELL_WHEEL_SKILLS } from "./ui/spell_wheel.js";
import { createGravitationPull } from "./skills/gravitation_pull.js";
import { GRAVITATION_VISUAL_ID } from "./skills/gravitation_visuals.js";
import { AMATERASU_PROBE_ID, TARGET_MARK_ENTITY_ID, createTargetSelector } from "./core/target_selector.js";
import { SOLAR_BEAM_START, renderSolarBeam } from "./skills/solar_beam_visual.js";

// ========================================================
// KONSTANTA GLOBAL & VARIABEL STATIS (OPTIMASI MEMORI)
// ========================================================
const TWO_PI = Math.PI * 2;
const SOLAR_CIRCLE_ID = "aethelgard:solar_circle";

const SOLAR_BEAM_RADIUS = 1.5;
const SOLAR_CHARGE_TICKS = 50; // 2.5s synchronized with animation.aethelgard.solar_charge
const SOLAR_FIRE_TICKS = 220;  // 11.0s synchronized with animation.aethelgard.solar_fire and the beam audio.
const SOLAR_TOTAL_TICKS = SOLAR_CHARGE_TICKS + SOLAR_FIRE_TICKS;
const SOLAR_SOUND_SEGMENT_TICKS = 10; // Consecutive half-second sections of the original OGG.
const SOLAR_CIRCLE_OFFSET = 2.35;
const SOLAR_SLOWNESS_AMPLIFIER = 3; // Level 4 (Slowness IV)
const TELEPORT_CHARGE_TICKS = 40;
const BOUNDARY_MANA_PER_SECOND = 5;
const BOUNDARY_DRAIN_INTERVAL_TICKS = 4;
const UNLIMITED_EFFECT_TICKS = 20000000;
const BOUNDARY_EFFECTS = Object.freeze([
    Object.freeze({ id: "regeneration", amplifier: 2 }),
    Object.freeze({ id: "absorption", amplifier: 3 }),
    Object.freeze({ id: "fire_resistance", amplifier: 0 }),
    Object.freeze({ id: "resistance", amplifier: 0 })
]);
const SOLAR_FIRE_OFFSETS = [
    { x: -1, z: -1 }, { x: 0, z: -1 }, { x: 1, z: -1 },
    { x: -1, z: 0 }, { x: 0, z: 0 }, { x: 1, z: 0 },
    { x: -1, z: 1 }, { x: 0, z: 1 }, { x: 1, z: 1 }
];

// ========================================================
// MANAJEMEN STATUS INTERNAL & INSTANCE SKILL
// ========================================================
const playerSolarCleanup = new Map();
const playerArmState = new Map();
const playerActiveSkill = new Map();
const playerInfinity = new Map();

const playerSneakTime = new Map();

let globalTick = 0;

function buildUnitRing(count) {
    const cos = new Float64Array(count);
    const sin = new Float64Array(count);
    for (let i = 0; i < count; i++) {
        const a = (i * TWO_PI) / count;
        cos[i] = Math.cos(a);
        sin[i] = Math.sin(a);
    }
    return { count, cos, sin };
}

const RING_16 = buildUnitRing(16);
const RING_24 = buildUnitRing(24);

const SOLAR_HELIX_COS = new Float64Array(201);
const SOLAR_HELIX_SIN = new Float64Array(201);
for (let d = 0; d <= 200; d++) {
    const a = d * 1.6;
    SOLAR_HELIX_COS[d] = Math.cos(a);
    SOLAR_HELIX_SIN[d] = Math.sin(a);
}

function isEntityValid(ent) {
    try {
        return !!ent && (typeof ent.isValid === "function" ? ent.isValid() : ent.isValid !== false);
    } catch (e) {
        return false;
    }
}

function normalizeYaw(angle) {
    if (!Number.isFinite(angle)) return 0;
    const wrapped = ((((angle + 180) % 360) + 360) % 360) - 180;
    return Math.max(-180, Math.min(180, wrapped));
}

function clampPitch(angle) {
    if (!Number.isFinite(angle)) return 0;
    return Math.max(-90, Math.min(90, angle));
}

// ========================================================
// HELPER FUNCTIONS (Anti-Crash & Caching)
// ========================================================
function playLoudSound(player, soundId, loc, pitch = 1.0, times = 5, volume = 1.0) {
    if (!player) return;
    const x = Math.floor(loc.x), y = Math.floor(loc.y), z = Math.floor(loc.z);
    for (let i = 0; i < times; i++) {
        try { player.runCommand(`playsound ${soundId} @a ${x} ${y} ${z} ${volume.toFixed(1)} ${pitch}`); } catch (e) {}
    }
}

function spawnParticleSafe(dim, particleId, loc, variables) {
    try { dim.spawnParticle(particleId, loc, variables); } catch (e) {}
}

function isHelperEntity(ent) {
    const id = ent?.typeId;
    return id === ECHO_ENTITY_ID || id === AMATERASU_PROBE_ID || id === TARGET_MARK_ENTITY_ID ||
        id === CHRONOS_DIAL_ID || id === SOLAR_CIRCLE_ID || id === SUSANO_FX ||
        id === TSUKUMO_FX_ID || id === TSUKUMO_NEEDLE_ID || id === GRAVITATION_VISUAL_ID;
}

function removeEntitySafe(ent) {
    if (!ent) return;
    try { ent.remove(); }
    catch (e) { try { ent.triggerEvent("aethelgard:despawn"); } catch (ignored) {} }
}

function cleanSolarCircleOrphans() {
    for (const dimId of ["overworld", "nether", "the_end"]) {
        try {
            const dim = world.getDimension(dimId);
            for (const ent of dim.getEntities({ type: SOLAR_CIRCLE_ID })) {
                removeEntitySafe(ent);
            }
        } catch (e) {}
    }
}

function getEntitiesSafe(dim, loc, maxDist) {
    try { return dim.getEntities({ location: loc, maxDistance: maxDist }); } 
    catch (e) {
        try { return dim.getEntities({ location: loc, maxDistance: Math.max(1, maxDist / 2) }); } 
        catch (ex) { return []; }
    }
}

function ensureBoundaryEffects(player) {
    for (const spec of BOUNDARY_EFFECTS) {
        try {
            const existing = player.getEffect(spec.id);
            const needsApply = !existing || existing.amplifier < spec.amplifier || (existing.duration >= 0 && existing.duration < 1000000);
            if (needsApply) {
                player.addEffect(spec.id, UNLIMITED_EFFECT_TICKS, { amplifier: spec.amplifier, showParticles: false });
            }
        } catch (e) {}
    }
}

function clearBoundaryEffects(player) {
    for (const spec of BOUNDARY_EFFECTS) {
        try { player.removeEffect(spec.id); } catch (e) {}
    }
}

function getObservationZones(players) {
    const zones = [];
    for (const player of players) {
        try {
            if (!isEntityValid(player) || (player.getComponent("minecraft:health")?.currentValue ?? 0) <= 0 ||
                !targetSelector.hasCatalyst(player)) continue;
            const heldId = player.getComponent("minecraft:equippable")?.getEquipment("Mainhand")?.typeId;
            let radius = 32;
            if (heldId === CATALYST_ID) radius = 100;
            else if (echoesOfRuin.isActive(player.id)) radius = 48;
            zones.push({ dimension: player.dimension, origin: player.location, radius });
        } catch (e) {}
    }
    try {
        for (const zone of chronosStasis.getObservationZones()) zones.push(zone);
    } catch (e) {}
    return zones;
}

const targetSelector = createTargetSelector({ world, isHelperEntity, getObservationZones });

const echoesOfRuin = createEchoesOfRuin({
    world, manaPool, activeCasting, targetSelector, playLoudSound, spawnParticleSafe, igniteFireSafe
});
const explosion = createExplosion({ manaPool, spawnParticleSafe, getEntitiesSafe, isHelperEntity, buildUnitRing });
system.runInterval(() => {
    updateSusanoCombos(targetSelector);
    updateTsukumo();
}, 1);
const amaterasu = createAmaterasu({
    world, manaPool, activeCasting, targetSelector, playLoudSound, spawnParticleSafe, MolangVariableMap
});
const safeTeleport = createSafeTeleport({ world, manaPool, activeCasting, playLoudSound, spawnParticleSafe });
const chronosStasis = createChronosStasis({
    world, manaPool, activeCasting, targetSelector, playLoudSound, spawnParticleSafe, getEntitiesSafe, MolangVariableMap
});
const gravitationPull = createGravitationPull({
    manaPool, activeCasting, targetSelector, playLoudSound, spawnParticleSafe,
    isFrozenEntity: entityId => chronosStasis.isFrozenEntity(entityId)
});

function formatHudValue(label, value) {
    return `§f${label} ${value}`;
}

function renderPlayerHud(player, currentMana = manaPool.get(player), sneakTicks = playerSneakTime.get(player.id) || 0,
    mainhand = player.getComponent("minecraft:equippable")?.getEquipmentSlot("Mainhand")) {
    const heldType = mainhand?.hasItem() ? mainhand.typeId : undefined;
    if (heldType !== SUSANO_SWORD && heldType !== SUSANO_TSUKUMO && !player.hasTag(SOULBOUND_TAG)) return;

    const playerId = player.id;
    const skill = SPELL_WHEEL_SKILLS[playerActiveSkill.get(playerId)] ?? SPELL_WHEEL_SKILLS[0];
    const fields = [`§b${currentMana}`, `§f[${skill.name}]`];
    if (heldType === SUSANO_SWORD) {
        const durability = getSusanoDurability(mainhand.getItem());
        if (durability !== undefined) fields.push(formatHudValue("D", durability));
    } else if (heldType === SUSANO_TSUKUMO) {
        fields.push(formatHudValue("T", getTsukumoReserve(player)));
    }

    const echoSeconds = echoesOfRuin.remainingSeconds(playerId);
    if (echoSeconds !== undefined) fields.push(formatHudValue("E", echoSeconds + "s"));
    const chronosSeconds = chronosStasis.remainingSeconds(playerId);
    if (chronosSeconds !== undefined) fields.push(formatHudValue("CS", chronosSeconds + "s"));

    if (activeCasting.has(playerId)) fields.push("§cLock");
    if (playerInfinity.get(playerId)) fields.push("§fBnd");
    if (sneakTicks >= TELEPORT_CHARGE_TICKS) {
        fields.push("§fTP+");
    } else if (sneakTicks > 0) {
        fields.push("§fTP…");
    }

    try { player.onScreenDisplay.setActionBar(fields.join(" §7| ") + "§r"); } catch (e) {}
}

const spellWheel = createSpellWheel({
    system,
    manaPool,
    activeCasting,
    playerActiveSkill,
    playerInfinity,
    echoesOfRuin,
    chronosStasis,
    playLoudSound,
    onSkillSelected: player => renderPlayerHud(player)
});
system.run(() => {
    safeTeleport.cleanOrphans();
    cleanSolarCircleOrphans();
    explosion.cleanOrphans();
    // Native lock/keep-on-death descriptions use Minecraft's world-wide tag display.
    try { world.gameRules.showTags = false; }
    catch (e) { try { world.getDimension("overworld").runCommand("gamerule showtags false"); } catch (ignored) {} }
    echoesOfRuin.cleanOrphans();
    targetSelector.cleanOrphans();
    amaterasu.cleanOrphans();
    chronosStasis.cleanOrphans();
    cleanTsukumoOrphans();
});

// ========================================================
// FUNGSI EKSEKUSI TELEPORTASI (PEMERIKSAAN RUANG PENUH)
// ========================================================
function isTeleportReady(player) {
    const id = player.id;
    return player.isSneaking && (playerSneakTime.get(id) || 0) >= TELEPORT_CHARGE_TICKS &&
        !activeCasting.has(id) && !spellWheel.isInteractionBlocked(id);
}

function tryUseChargedTeleport(player) {
    if (!isTeleportReady(player)) return false;
    if (safeTeleport.start(player)) playerSneakTime.delete(player.id);
    return true;
}

system.beforeEvents.startup.subscribe(({ itemComponentRegistry }) => {
    itemComponentRegistry.registerCustomComponent("aethelgard:astral_teleport", {
        onUse: ({ source }) => tryUseChargedTeleport(source)
    });
});

function interceptSwordTeleport(event) {
    const { itemStack, player } = event;
    const isSusanoWeapon = itemStack?.typeId === SUSANO_SWORD || itemStack?.typeId === SUSANO_TSUKUMO;
    if (event.isFirstEvent === false || !isSusanoWeapon || !isTeleportReady(player)) return;
    event.cancel = true;
    system.run(() => {
        const heldId = isEntityValid(player) ? player.getComponent("minecraft:equippable")?.getEquipment("Mainhand")?.typeId : undefined;
        if (heldId === SUSANO_SWORD || heldId === SUSANO_TSUKUMO) {
            tryUseChargedTeleport(player);
        }
    });
}

world.beforeEvents.playerInteractWithBlock.subscribe(interceptSwordTeleport);
world.beforeEvents.playerInteractWithEntity.subscribe(interceptSwordTeleport);

// ========================================================
// EVENT LISTENER: PENGGUNAAN ITEM CATALYST
// ========================================================
world.afterEvents.itemUse.subscribe((event) => {
    const { source, itemStack } = event;
    const playerId = source.id;

    if (itemStack.typeId !== CATALYST_ID) return;

    if (source.isSneaking) {
        if (activeCasting.has(playerId) || spellWheel.isInteractionBlocked(playerId)) return;
        if (tryUseChargedTeleport(source)) return;
        playerSneakTime.delete(playerId);
        spellWheel.open(source);
        return;
    }

    if (activeCasting.has(playerId) || playerSolarCleanup.has(playerId) || spellWheel.isInteractionBlocked(playerId)) return;
    const dim = source.dimension;
    const nowTime = Date.now();
    const viewDir = source.getViewDirection();
    const sLoc = source.location;

    const currentMana = manaPool.get(source);
    const activeSkill = playerActiveSkill.get(playerId) || 0;

    // --------------------------------------------------------
    // [SKILL 0] FIRE CHARGE
    // --------------------------------------------------------
    if (activeSkill === 0) {
        if (!manaPool.spend(source, SPELL_COST.fireCharge)) {
            notifyInsufficientMana(source, SKILL_NAMES.fireCharge, SPELL_COST.fireCharge);
            playLoudSound(source, "note.bass", sLoc, 0.5, 3);
            return;
        }

        if (nowTime > (playerArmState.get(playerId) || 0)) {
            try { source.playAnimation("animation.aethelgard.fire_charge.cast"); } catch (e) {}
        }
        playerArmState.set(playerId, nowTime + 500);

        const headLoc = source.getHeadLocation();
        let currentLoc = { x: headLoc.x + viewDir.x, y: headLoc.y + viewDir.y, z: headLoc.z + viewDir.z };
        let distanceTravelled = 0;
        let hit = false;
        let fireTargetLoc = null;

        playLoudSound(source, "mob.blaze.shoot", headLoc, 1.2, 4);

        const projInterval = system.runInterval(() => {
            if (hit || distanceTravelled > 200) {
                system.clearRun(projInterval);
                return;
            }

            const { x: startX, y: startY, z: startZ } = currentLoc;

            for (let i = 1; i <= 4; i++) {
                const checkLoc = { 
                    x: startX + (viewDir.x * 0.5 * i), 
                    y: startY + (viewDir.y * 0.5 * i), 
                    z: startZ + (viewDir.z * 0.5 * i) 
                };
                let hitEntity = false;

                const targets = getEntitiesSafe(dim, checkLoc, 1.5);
                for (const ent of targets) {
                    if (ent.id === playerId || isHelperEntity(ent)) continue;
                    hitEntity = true; hit = true; currentLoc = checkLoc;
                    spawnParticleSafe(dim, "minecraft:large_explosion", currentLoc);
                    try { applySkillMeleeHit(source, ent, 6); } catch (e) {}
                    try { ent.setOnFire(5); } catch (e) {}
                    fireTargetLoc = { x: checkLoc.x, y: checkLoc.y - 1, z: checkLoc.z };
                    break;
                }
                
                if (hitEntity) break;

                try {
                    const block = dim.getBlock(checkLoc);
                    if (block && !block.isAir && !block.isLiquid && block.typeId !== SUSANO_LIGHT) {
                        hit = true; currentLoc = checkLoc;
                        spawnParticleSafe(dim, "minecraft:large_explosion", currentLoc);
                        fireTargetLoc = { 
                            x: startX + (viewDir.x * 0.5 * (i - 1)), 
                            y: startY + (viewDir.y * 0.5 * (i - 1)), 
                            z: startZ + (viewDir.z * 0.5 * (i - 1)) 
                        };
                        break;
                    }
                } catch (e) { hit = true; break; }
            }

            if (!hit) {
                currentLoc.x += viewDir.x * 2.0; 
                currentLoc.y += viewDir.y * 2.0; 
                currentLoc.z += viewDir.z * 2.0;
                distanceTravelled += 2.0;
                spawnParticleSafe(dim, "minecraft:basic_flame_particle", currentLoc);
            } else if (fireTargetLoc) {
                igniteFireSafe(dim, fireTargetLoc);
            }
        }, 1);
    }

    // --------------------------------------------------------
    // [SKILL 1] MAGIC EXPLOSION
    // --------------------------------------------------------
    else if (activeSkill === 1) {
        explosion.start(source);
    }

    // --------------------------------------------------------
    // [SKILL 2] ABSOLUTE BOUNDARY
    // --------------------------------------------------------
    else if (activeSkill === 2) {
        const isInfActive = !playerInfinity.get(playerId);
        if (isInfActive && currentMana < BOUNDARY_MANA_PER_SECOND) {
            notifyInsufficientMana(source, SKILL_NAMES.absoluteBoundary, BOUNDARY_MANA_PER_SECOND);
            playLoudSound(source, "note.bass", sLoc, 0.5, 3);
            return;
        }

        playerInfinity.set(playerId, isInfActive);

        if (isInfActive) {
            ensureBoundaryEffects(source);
            playLoudSound(source, "beacon.activate", sLoc, 1.5, 5);
        } else {
            clearBoundaryEffects(source);
            try { source.runCommand(`playsound beacon.deactivate @s ~ ~ ~ 1.0 1.5`); } catch (e) {}
        }
    }

    // --------------------------------------------------------
    // [SKILL 3] SOLAR BEAM
    // --------------------------------------------------------
    else if (activeSkill === 3) {
        if (playerSolarCleanup.has(playerId)) return;
        if (!manaPool.spend(source, SPELL_COST.solarBeam)) {
            notifyInsufficientMana(source, SKILL_NAMES.solarBeam, SPELL_COST.solarBeam);
            playLoudSound(source, "note.bass", sLoc, 0.5, 3);
            return;
        }

        activeCasting.add(playerId);

        let phaseTick = 0;
        let solarCircle = null;

        const computeBeamRay = () => {
            const headLoc = source.getHeadLocation();
            const vDir = source.getViewDirection();
            const rot = source.getRotation();
            const origin = { x: headLoc.x, y: headLoc.y - 0.18, z: headLoc.z };
            let maxDist = 200;
            let fireImpactLoc = null;

            try {
                const raycast = source.getBlockFromViewDirection({ maxDistance: 200 });
                if (raycast && raycast.block) {
                    const bLoc = raycast.block.location;
                    fireImpactLoc = { x: bLoc.x, y: bLoc.y, z: bLoc.z };
                    maxDist = Math.hypot(bLoc.x - origin.x, bLoc.y - origin.y, bLoc.z - origin.z);
                }
            } catch (e) {}

            const circleDist = Math.min(SOLAR_CIRCLE_OFFSET, Math.max(1.2, maxDist - 0.25));
            const circleLoc = {
                x: origin.x + vDir.x * circleDist,
                y: origin.y + vDir.y * circleDist,
                z: origin.z + vDir.z * circleDist
            };
            return { origin, vDir, rot, maxDist, fireImpactLoc, circleLoc };
        };

        const updateSolarCircle = (circleLoc, rot) => {
            if (!solarCircle) return;
            try {
                if (!isEntityValid(solarCircle)) return;
                const yaw = normalizeYaw(rot?.y);
                const pitch = clampPitch(rot?.x);
                solarCircle.setProperty("aethelgard:yaw", yaw);
                solarCircle.setProperty("aethelgard:pitch", pitch);
                solarCircle.teleport(circleLoc, { dimension: dim, rotation: { x: 0, y: yaw } });
            } catch (e) {}
        };

        try { source.playAnimation("animation.aethelgard.solar_charge"); } catch (e) {}
        playLoudSound(source, "beacon.activate", sLoc, 0.85, 3, 2.5);
        playLoudSound(source, "respawn_anchor.charge", sLoc, 0.8, 3, 2.0);
        try { source.addEffect("slowness", SOLAR_TOTAL_TICKS + 5, { amplifier: SOLAR_SLOWNESS_AMPLIFIER, showParticles: false }); } catch (e) {}

        try {
            const initRay = computeBeamRay();
            const initYaw = normalizeYaw(initRay.rot?.y);
            try {
                solarCircle = dim.spawnEntity(SOLAR_CIRCLE_ID, initRay.circleLoc, { initialRotation: initYaw });
            } catch (spawnErr) {
                solarCircle = dim.spawnEntity(SOLAR_CIRCLE_ID, initRay.circleLoc);
            }
            updateSolarCircle(initRay.circleLoc, initRay.rot);
        } catch (e) { solarCircle = null; }

        let cleanedUp = false;
        const cleanupSolar = (playEndAnim = true) => {
            if (cleanedUp) return;
            cleanedUp = true;
            playerSolarCleanup.delete(playerId);
            activeCasting.delete(playerId);
            system.clearRun(solarInterval);
            const activeCircle = solarCircle;
            solarCircle = null;
            if (playEndAnim && activeCircle) {
                try {
                    if (isEntityValid(activeCircle)) {
                        activeCircle.setProperty("aethelgard:closing", true);
                        system.runTimeout(() => removeEntitySafe(activeCircle), 8);
                    } else {
                        removeEntitySafe(activeCircle);
                    }
                } catch (e) { removeEntitySafe(activeCircle); }
            } else {
                removeEntitySafe(activeCircle);
            }
            try { source.removeEffect("slowness"); } catch (e) {}
            if (playEndAnim) {
                try { source.playAnimation("animation.aethelgard.solar_end"); } catch (e) {}
            }
        };
        playerSolarCleanup.set(playerId, cleanupSolar);

        const solarInterval = system.runInterval(() => {
            try {
                if (!isEntityValid(source) || source.dimension.id !== dim.id || (source.getComponent("minecraft:health")?.currentValue ?? 0) <= 0) {
                    cleanupSolar(false);
                    return;
                }

                phaseTick++;
                if (phaseTick > SOLAR_TOTAL_TICKS) {
                    cleanupSolar(true);
                    return;
                }

                // Keep Slowness 4 active across both charge and beam firing while allowing movement and jumps.
                try {
                    const slowEffect = source.getEffect("slowness");
                    if (!slowEffect || slowEffect.amplifier < SOLAR_SLOWNESS_AMPLIFIER || (slowEffect.duration >= 0 && slowEffect.duration < 10)) {
                        source.addEffect("slowness", (SOLAR_TOTAL_TICKS - phaseTick) + 5, { amplifier: SOLAR_SLOWNESS_AMPLIFIER, showParticles: false });
                    }
                } catch (e) {}

                const { origin, vDir, rot, maxDist, fireImpactLoc, circleLoc } = computeBeamRay();
                updateSolarCircle(circleLoc, rot);

                if (phaseTick < SOLAR_CHARGE_TICKS) {
                    if (phaseTick === 25) {
                        playLoudSound(source, "respawn_anchor.charge", origin, 1.15, 2, 1.8);
                    }
                    if (phaseTick % 2 === 0) {
                        const rnd = Math.random;
                        for (let s = 0; s < 5; s++) {
                            const r = 0.6 + rnd() * 2.2, a = rnd() * TWO_PI, dy = (rnd() - 0.5) * 2.2;
                            spawnParticleSafe(dim, s === 0 ? "minecraft:basic_flame_particle" : "minecraft:endrod", {
                                x: circleLoc.x + Math.cos(a) * r,
                                y: circleLoc.y + dy,
                                z: circleLoc.z + Math.sin(a) * r
                            });
                        }
                    }
                    return;
                }

                if (phaseTick === SOLAR_CHARGE_TICKS) {
                    try { source.playAnimation("animation.aethelgard.solar_fire"); } catch (e) {}
                }

                const fireTick = phaseTick - SOLAR_CHARGE_TICKS;
                // Each section starts at the caster's current position and can be heard by nearby players.
                if (fireTick < SOLAR_FIRE_TICKS && fireTick % SOLAR_SOUND_SEGMENT_TICKS === 0) {
                    const segment = fireTick / SOLAR_SOUND_SEGMENT_TICKS;
                    try { dim.playSound(`aethelgard.solar_fire.${segment}`, origin, { volume: 5 }); } catch (e) {}
                }

                if (fireTick % 2 === 0 || fireTick === 1) {
                    const lastSample = Math.floor(maxDist);
                    try {
                        renderSolarBeam(dim, origin, vDir, lastSample, fireTick, SOLAR_FIRE_TICKS, spawnParticleSafe);
                    } catch { /* A particle variable failure must not interrupt the cast. */ }
                    const hx = origin.x, hy = origin.y, hz = origin.z;
                    const vx = vDir.x, vy = vDir.y, vz = vDir.z;
                    const rnd = Math.random;
                    const flatMag = Math.hypot(vx, vz);
                    const rightX = flatMag > 0.000001 ? vz / flatMag : 1;
                    const rightZ = flatMag > 0.000001 ? -vx / flatMag : 0;
                    const upX = vy * rightZ, upY = vz * rightX - vx * rightZ, upZ = -vy * rightX;
                    const firePhase = fireTick * 0.35;
                    const cosF = Math.cos(firePhase), sinF = Math.sin(firePhase);

                    for (let d = SOLAR_BEAM_START; d <= lastSample; d += 1) {
                        const bx = hx + vx * d, by = hy + vy * d, bz = hz + vz * d;
                        spawnParticleSafe(dim, "minecraft:basic_flame_particle", { x: bx, y: by, z: bz });

                        const cosD = SOLAR_HELIX_COS[d], sinD = SOLAR_HELIX_SIN[d];
                        const cosA = cosF * cosD - sinF * sinD;
                        const sinA = sinF * cosD + cosF * sinD;
                        const radius = SOLAR_BEAM_RADIUS * (0.7 + rnd() * 0.3);
                        const ringX = cosA * radius, ringY = sinA * radius;
                        const ox = rightX * ringX + upX * ringY, oy = upY * ringY, oz = rightZ * ringX + upZ * ringY;
                        spawnParticleSafe(dim, "minecraft:basic_flame_particle", { x: bx + ox, y: by + oy, z: bz + oz });
                        spawnParticleSafe(dim, "minecraft:basic_flame_particle", { x: bx - ox, y: by - oy, z: bz - oz });

                        if (rnd() < 0.3) spawnParticleSafe(dim, "minecraft:endrod", { x: bx + (rnd() - 0.5) * 1.2, y: by + (rnd() - 0.5) * 1.2, z: bz + (rnd() - 0.5) * 1.2 });
                        if (rnd() < 0.2) spawnParticleSafe(dim, "minecraft:blue_flame_particle", { x: bx - ox * 0.8, y: by - oy * 0.8, z: bz - oz * 0.8 });
                    }
                }

                if (fireTick > 0 && fireTick % 5 === 0) {
                    if (fireImpactLoc) {
                        for (const off of SOLAR_FIRE_OFFSETS) {
                            igniteFireSafe(dim, { x: fireImpactLoc.x + off.x, y: fireImpactLoc.y, z: fireImpactLoc.z + off.z });
                        }
                    }

                    const hitThisPulse = new Set();
                    for (let d = 2; d <= maxDist; d += 4) {
                        const checkLoc = { x: origin.x + vDir.x * d, y: origin.y + vDir.y * d, z: origin.z + vDir.z * d };
                        const targets = getEntitiesSafe(dim, checkLoc, 4.0);
                        for (const ent of targets) {
                            if (hitThisPulse.has(ent.id) || ent.id === playerId || isHelperEntity(ent) || ent.typeId === "minecraft:item" || ent.typeId === "minecraft:xp_orb") continue;
                            hitThisPulse.add(ent.id);
                            try { ent.applyDamage(5, { cause: "magic", damagingEntity: source }); } catch (e) {}
                            try { ent.applyKnockback(vDir.x, vDir.z, 2.0, 0.2); } catch (kErr) {}
                            try { ent.setOnFire(5); } catch (e) {}
                        }
                    }
                }
            } catch (err) { cleanupSolar(false); }
        }, 1);
    }
    // --------------------------------------------------------
    // [SKILL 4] ECHOES OF RUIN
    // --------------------------------------------------------
    else if (activeSkill === 4) {
        echoesOfRuin.toggle(source);
    }
    // --------------------------------------------------------
    // [SKILL 5] AMATERASU
    // --------------------------------------------------------
    else if (activeSkill === 5) {
        const snapshot = amaterasu.capture(source);
        system.run(() => amaterasu.cast(source, snapshot));
    }
    // --------------------------------------------------------
    // [SKILL 6] CHRONOS STASIS
    // --------------------------------------------------------
    else if (activeSkill === 6) {
        system.run(() => chronosStasis.activateOrDetonate(source));
    }
    // --------------------------------------------------------
    // [SKILL 7] GRAVITATION PULL (marked targets only, no damage)
    // --------------------------------------------------------
    else if (activeSkill === 7) {
        system.run(() => gravitationPull.cast(source));
    }
});

// ========================================================
// PENCEGAHAN DROP ITEM ENTITY
// ========================================================
world.afterEvents.entitySpawn.subscribe((event) => {
    if (event.entity?.typeId === "minecraft:item") {
        system.runTimeout(() => {
            try {
                const itemComp = event.entity.getComponent("minecraft:item");
                if (itemComp && itemComp.itemStack && itemComp.itemStack.typeId === CATALYST_ID) {
                    event.entity.kill(); 
                }
            } catch(e) {}
        }, 1);
    }
});

// ========================================================
// REGENERASI MANA GLOBAL, HUD, & SYSTEM TICK UTAMA
// ========================================================
system.runInterval(() => {
    globalTick++;
    const currentTickTime = Date.now();

    const players = world.getAllPlayers();
    safeTeleport.update(players);
    explosion.update();
    targetSelector.update(players);
    echoesOfRuin.update(players);
    amaterasu.update(players);
    chronosStasis.update(players);
    gravitationPull.update(players);
    for (const player of players) {
        try {
            const playerId = player.id;
            const dim = player.dimension;
            try { enforceCatalyst(player); } catch { /* Retry when the inventory is available. */ }

            if (!activeCasting.has(playerId) && playerArmState.get(playerId) !== 0 && currentTickTime > (playerArmState.get(playerId) || 0)) {
                try { player.playAnimation("animation.aethelgard.fire_charge.recover"); } catch (e) {}
                playerArmState.set(playerId, 0);
            }

            let currentMana = manaPool.get(player);
            let isInfActive = playerInfinity.get(playerId) || false;

            if (isInfActive) {
                if (globalTick % BOUNDARY_DRAIN_INTERVAL_TICKS === 0) {
                    if (currentMana >= 1) {
                        manaPool.spend(player, 1);
                        currentMana = manaPool.get(player);
                    } else {
                        isInfActive = false;
                        playerInfinity.set(playerId, false);
                        notifySkill(player, SKILL_NAMES.absoluteBoundary, "Deactivated because you ran out of mana.");
                        try { player.runCommand(`playsound beacon.deactivate @s ~ ~ ~ 1.0 1.5`); } catch (e) {}
                        clearBoundaryEffects(player);
                    }
                }
            }

            if (!isInfActive && !chronosStasis.isActive(playerId) && !activeCasting.has(playerId) && !playerSolarCleanup.has(playerId) && globalTick % 20 === 0 && currentMana < 1000) {
                currentMana = manaPool.regenerate(player, 3);
            }

            if (isInfActive) {
                ensureBoundaryEffects(player);
                const pLoc = player.location;
                if (globalTick % 2 === 0) {
                    const pAngleOuter = globalTick * 0.15, pAngleInner = globalTick * -0.2;
                    const cosO = Math.cos(pAngleOuter), sinO = Math.sin(pAngleOuter);
                    const cosI = Math.cos(pAngleInner), sinI = Math.sin(pAngleInner);
                    const py = pLoc.y + 0.1;
                    for (let i = 0; i < RING_24.count; i++) {
                        const cosA = cosO * RING_24.cos[i] - sinO * RING_24.sin[i];
                        const sinA = sinO * RING_24.cos[i] + cosO * RING_24.sin[i];
                        spawnParticleSafe(dim, "minecraft:basic_flame_particle", { x: pLoc.x + cosA * 3.5, y: py, z: pLoc.z + sinA * 3.5 });
                    }
                    for (let i = 0; i < RING_16.count; i++) {
                        const cosA = cosI * RING_16.cos[i] - sinI * RING_16.sin[i];
                        const sinA = sinI * RING_16.cos[i] + cosI * RING_16.sin[i];
                        spawnParticleSafe(dim, "minecraft:dragon_breath_trail", { x: pLoc.x + cosA * 1.3, y: py, z: pLoc.z + sinA * 1.3 });
                    }
                }

                const entities = getEntitiesSafe(dim, pLoc, 5.5);
                for (const ent of entities) {
                    if (ent.id === playerId || isHelperEntity(ent) || ent.typeId === "minecraft:item" || ent.typeId === "minecraft:xp_orb" || chronosStasis.isFrozenEntity(ent.id) || gravitationPull.isPullingTarget(playerId, ent.id)) continue;
                    let dx = ent.location.x - pLoc.x, dz = ent.location.z - pLoc.z, mag = Math.sqrt(dx * dx + dz * dz);
                    if (mag < 3.5) {
                        if (mag === 0) { dx = 1; dz = 0; mag = 1; }
                        try {
                            ent.teleport({ x: pLoc.x + (dx / mag) * 3.5, y: ent.location.y, z: pLoc.z + (dz / mag) * 3.5 }, { dimension: dim });
                            try { ent.clearVelocity(); } catch (e) {}
                        } catch (e) {}
                    }
                }
            }

            let sneakTicks = playerSneakTime.get(playerId) || 0;
            enforceSusanoLock(player);
            enforceTsukumoLock(player);
            enforceSusanoArmorProtection(player, globalTick);
            enforceTsukumoInventory(player);
            const equipComp = player.getComponent("equippable");
            const mainhand = equipComp ? equipComp.getEquipmentSlot("Mainhand") : null;
            const heldItem = mainhand?.hasItem() ? mainhand : undefined;
            updateSusanoGrip(player, heldItem);
            updateTsukumoGrip(player, heldItem, globalTick);
            const canChargeTeleport = heldItem?.typeId === CATALYST_ID || heldItem?.typeId === SUSANO_SWORD || heldItem?.typeId === SUSANO_TSUKUMO;

            if (spellWheel.isOpen(playerId) && activeCasting.has(playerId)) {
                spellWheel.cancel(playerId, player);
            }

            if (player.isSneaking && canChargeTeleport && !activeCasting.has(playerId) && !spellWheel.isOpen(playerId)) {
                sneakTicks++;
                playerSneakTime.set(playerId, sneakTicks);

                if (sneakTicks < TELEPORT_CHARGE_TICKS) {
                    if (sneakTicks % 2 === 0) {
                        const radius = 3.5 * (1 - sneakTicks / TELEPORT_CHARGE_TICKS);
                        const pLoc = player.location;
                        for (let i = 0; i < 3; i++) {
                            const angle = Math.random() * TWO_PI;
                            const px = pLoc.x + Math.cos(angle) * radius;
                            const py = pLoc.y + 1.0 + (Math.random() - 0.5) * 2;
                            const pz = pLoc.z + Math.sin(angle) * radius;
                            spawnParticleSafe(dim, "minecraft:endrod", { x: px, y: py, z: pz });
                        }
                    }
                }

                if (sneakTicks >= TELEPORT_CHARGE_TICKS) {
                    if (sneakTicks === TELEPORT_CHARGE_TICKS) {
                        try { player.runCommand(`playsound random.levelup @s ~ ~ ~ 0.5 2.0`); } catch(e) {}
                    }
                    if (sneakTicks % 5 === 0) {
                        const pLoc = player.location;
                        spawnParticleSafe(dim, "minecraft:endrod", { x: pLoc.x, y: pLoc.y + 1, z: pLoc.z });
                    }
                }
            } else {
                sneakTicks = 0;
                playerSneakTime.delete(playerId);
            }

            renderPlayerHud(player, currentMana, sneakTicks, mainhand);
        } catch (e) {}
    }
}, 1);

// ========================================================
// PEMBERSIHAN SAAT PEMAIN SPAWN / MATI
// ========================================================
world.afterEvents.playerSpawn.subscribe((event) => {
    const player = event.player;
    spellWheel.cancel(player.id, player);

    safeTeleport.cancel(player.id);
    explosion.cancel(player.id);
    gravitationPull.cancel(player.id);
    const amaterasuRecovered = amaterasu.resetPlayer(player);
    const chronosRecovered = chronosStasis.resetPlayer(player);
    playerSolarCleanup.get(player.id)?.(false);
    echoesOfRuin.clear(player.id);
    playerInfinity.set(player.id, false);
    activeCasting.delete(player.id);
    playerSneakTime.delete(player.id);
    
    clearBoundaryEffects(player);
    try { player.removeEffect("speed"); } catch (e) {}
    if (!amaterasuRecovered && !chronosRecovered) {
        try { player.runCommand(`inputpermission set @s movement enabled`); } catch (e) {}
    }

    if (!event.initialSpawn) {
        targetSelector.clearPlayer(player.id);
    }

    try { enforceCatalyst(player); } catch { /* The next update retries unavailable inventories. */ }
});
// Companions and combat memory belong to the current player lifecycle.
world.afterEvents.playerLeave.subscribe((event) => {
    const id = event.playerId;
    spellWheel.cancel(id);


    safeTeleport.cancel(id);
    explosion.cancel(id);
    gravitationPull.cancel(id);
    gravitationPull.forgetEntity(id);
    playerSolarCleanup.get(id)?.(false);
    echoesOfRuin.clear(id);
    amaterasu.cancel(id, true);
    chronosStasis.cancel(id, true);
    targetSelector.clearPlayer(id);
    manaPool.forget?.(id);
    activeCasting.delete(id);
    playerArmState.delete(id);
    playerActiveSkill.delete(id);
    playerInfinity.delete(id);
    playerSneakTime.delete(id);
});
world.afterEvents.entityDie.subscribe((event) => {
    gravitationPull.forgetEntity(event.deadEntity.id);
    if (event.deadEntity.typeId === "minecraft:player") {
        spellWheel.cancel(event.deadEntity.id, event.deadEntity);

        safeTeleport.cancel(event.deadEntity.id);
        explosion.cancel(event.deadEntity.id);
        gravitationPull.cancel(event.deadEntity.id);
        playerSolarCleanup.get(event.deadEntity.id)?.(false);
        playerInfinity.set(event.deadEntity.id, false);
        clearBoundaryEffects(event.deadEntity);
        amaterasu.cancel(event.deadEntity.id, true);
        chronosStasis.cancel(event.deadEntity.id, true);
        echoesOfRuin.clear(event.deadEntity.id);
        targetSelector.clearPlayer(event.deadEntity.id);
    } else {
        echoesOfRuin.forgetEntity(event.deadEntity.id);
        amaterasu.forgetEntity(event.deadEntity.id);
        chronosStasis.forgetEntity(event.deadEntity.id);
        targetSelector.forgetEntity(event.deadEntity.id);
    }
});
world.afterEvents.playerDimensionChange.subscribe((event) => {
    spellWheel.cancel(event.player.id, event.player);

    playerSneakTime.delete(event.player.id);
    safeTeleport.cancel(event.player.id);
    explosion.cancel(event.player.id);
    gravitationPull.cancel(event.player.id);
    gravitationPull.forgetEntity(event.player.id);
    playerSolarCleanup.get(event.player.id)?.(false);
    amaterasu.resetPlayer(event.player);
    chronosStasis.resetPlayer(event.player);
    echoesOfRuin.clear(event.player.id, "Dimension changed.", event.player);
});
