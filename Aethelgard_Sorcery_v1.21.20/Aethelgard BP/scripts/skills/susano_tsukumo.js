import { EntityDamageCause, EquipmentSlot, ItemLockMode, ItemStack, system, world } from "@minecraft/server";
import { activeCasting } from "../core/active_casting.js";
import { CATALYST_ID } from "../core/catalyst.js";
import { SUSANO_SWORD, SUSANO_TSUKUMO } from "../core/susano_durability.js";
import { SUSANO_LIGHT } from "../core/susano_light.js";
import { isProtectedPlayer } from "../core/target_selector.js";
import { applyTsukumoProjectileDamage, countSusanoArmorPieces, getSusanoArmorMitigation, hasSusanoArmor } from "./susano_armor.js";

export { SUSANO_TSUKUMO };
export const TSUKUMO_NEEDLE_ID = "aethelgard:tsukumo_needle";
export const TSUKUMO_FX_ID = "aethelgard:tsukumo_fx";

export const TSUKUMO_STACK_SIZE = 64;
export const TSUKUMO_INITIAL_RESERVE = 448;
export const TSUKUMO_TOTAL_CAPACITY = TSUKUMO_STACK_SIZE + TSUKUMO_INITIAL_RESERVE;
export const TSUKUMO_NEEDLE_DAMAGE = 4;

const LEGACY_RESERVE_CAPACITY = 256;
const PROP_ACTIVE = "aethelgard:tsukumo_active";
const PROP_LEGACY_RESERVE = "aethelgard:tsukumo_reserve";
const PROP_RESERVE = "aethelgard:tsukumo_reserve_v2";
const PROP_SLOT = "aethelgard:tsukumo_slot";

const POSE_CONTROLLER = "controller.animation.aethelgard.tsukumo_attack";
const FIRST_PERSON_POSE_CONTROLLER = "controller.animation.aethelgard.tsukumo_first_person";
const UNEQUIPPED = `!q.is_item_name_any('slot.weapon.mainhand', 0, '${SUSANO_TSUKUMO}')`;

// Projectile physics & lifecycle constants
const NEEDLE_SPEED = 2.6;          // High-velocity razor needle (52 blocks/sec)
const NEEDLE_GRAVITY = 0.014;      // Very light gravity for sharp, accurate trajectories
const NEEDLE_DRAG = 0.997;
const NEEDLE_MAX_FLIGHT_TICKS = 80;
const NEEDLE_EMBED_HOLD_TICKS = 48;    // 2.40s pulsing glow stuck in block
const NEEDLE_DISSOLVE_TICKS = 7;       // 0.35s dissolve into crimson embers (total 2.75s, inside 2-3s)
const MAX_ACTIVE_PROJECTILES = 96;
const MAX_EMBEDDED_NEEDLES = 48;
const ENTITY_HIT_RADIUS = 0.56;
const AIM_CONVERGE_DISTANCE = 48;
const HURT_TIME_TICKS = 10;
const DAMAGE_TOLERANCE = 0.001;

const HELPER_AND_IGNORED_TYPES = new Set([
    "minecraft:item",
    "minecraft:xp_orb",
    "minecraft:armor_stand",
    "minecraft:lightning_bolt",
    "minecraft:area_effect_cloud",
    "aethelgard:susano_combo_fx",
    "aethelgard:amaterasu_probe",
    "aethelgard:target_mark",
    "aethelgard:ruin_echo",
    "aethelgard:chronos_dial",
    "aethelgard:solar_circle",
    TSUKUMO_FX_ID,
    TSUKUMO_NEEDLE_ID
]);

const NON_PLAYER_EQUIP_SLOTS = [
    EquipmentSlot.Head,
    EquipmentSlot.Chest,
    EquipmentSlot.Legs,
    EquipmentSlot.Feet,
    EquipmentSlot.Mainhand,
    EquipmentSlot.Offhand
].filter(Boolean);

// 5-Stage Infinite Loop Choreography (1 -> 2 -> 3 -> 4 -> 5 -> 1 -> ...)
// No finisher climax: Stage 5 flows directly into Stage 1's loop clip at the exact matching pose!
export const TSUKUMO_COMBO_STAGES = Object.freeze([
    Object.freeze({
        name: "Crimson Flick",
        openAnim: "animation.aethelgard.tsukumo.combo1_open",
        loopAnim: "animation.aethelgard.tsukumo.combo1_loop",
        fpOpenAnim: "animation.aethelgard.tsukumo_view.combo1_open",
        fpLoopAnim: "animation.aethelgard.tsukumo_view.combo1_loop",
        fxStateOpen: 1,
        fxStateLoop: 6,
        open: 7,
        close: 26,      // 1.30s responsive combo window
        poseTicks: 34,  // 1.70s full recovery to idle
        bufferFrom: 2,
        sound: "aethelgard.tsukumo.throw",
        pitch: 1.00,
        shake: "0.06 0.12 positional",
        shots: Object.freeze([
            Object.freeze({ tick: 2, yawOff: 5.5, pitchOff: 0.0, sideOff: 0.34, upOff: -0.08 }),
            Object.freeze({ tick: 3, yawOff: 0.0, pitchOff: 0.0, sideOff: 0.08, upOff: -0.10 }),
            Object.freeze({ tick: 4, yawOff: -5.5, pitchOff: 0.0, sideOff: -0.18, upOff: -0.12 })
        ])
    }),
    Object.freeze({
        name: "Reverse Cross Sweep",
        openAnim: "animation.aethelgard.tsukumo.combo2",
        loopAnim: "animation.aethelgard.tsukumo.combo2",
        fpOpenAnim: "animation.aethelgard.tsukumo_view.combo2",
        fpLoopAnim: "animation.aethelgard.tsukumo_view.combo2",
        fxStateOpen: 2,
        fxStateLoop: 2,
        open: 7,
        close: 26,
        poseTicks: 34,
        bufferFrom: 2,
        sound: "aethelgard.tsukumo.throw",
        pitch: 1.08,
        shake: "0.07 0.14 positional",
        shots: Object.freeze([
            Object.freeze({ tick: 2, yawOff: -4.8, pitchOff: 3.2, sideOff: -0.26, upOff: -0.26 }),
            Object.freeze({ tick: 3, yawOff: 0.0, pitchOff: 0.0, sideOff: 0.06, upOff: -0.06 }),
            Object.freeze({ tick: 4, yawOff: 4.8, pitchOff: -3.2, sideOff: 0.34, upOff: 0.14 })
        ])
    }),
    Object.freeze({
        name: "Phantom Whip-Spin",
        openAnim: "animation.aethelgard.tsukumo.combo3",
        loopAnim: "animation.aethelgard.tsukumo.combo3",
        fpOpenAnim: "animation.aethelgard.tsukumo_view.combo3",
        fpLoopAnim: "animation.aethelgard.tsukumo_view.combo3",
        fxStateOpen: 3,
        fxStateLoop: 3,
        open: 9,
        close: 28,      // 1.40s responsive combo window
        poseTicks: 36,
        bufferFrom: 3,
        sound: "aethelgard.tsukumo.throw",
        pitch: 1.16,
        shake: "0.10 0.18 rotational",
        shots: Object.freeze([
            Object.freeze({ tick: 3, yawOff: 8.5, pitchOff: -1.6, sideOff: 0.38, upOff: 0.04 }),
            Object.freeze({ tick: 4, yawOff: 2.8, pitchOff: 0.4, sideOff: 0.14, upOff: -0.04 }),
            Object.freeze({ tick: 5, yawOff: -2.8, pitchOff: 0.4, sideOff: -0.14, upOff: -0.08 }),
            Object.freeze({ tick: 6, yawOff: -8.5, pitchOff: -1.6, sideOff: -0.34, upOff: -0.16 })
        ])
    }),
    Object.freeze({
        name: "Twin-Stream Flurry",
        openAnim: "animation.aethelgard.tsukumo.combo4",
        loopAnim: "animation.aethelgard.tsukumo.combo4",
        fpOpenAnim: "animation.aethelgard.tsukumo_view.combo4",
        fpLoopAnim: "animation.aethelgard.tsukumo_view.combo4",
        fxStateOpen: 4,
        fxStateLoop: 4,
        open: 9,
        close: 28,
        poseTicks: 36,
        bufferFrom: 4,
        sound: "aethelgard.tsukumo.flurry",
        pitch: 1.22,
        shake: "0.05 0.10 positional",
        shots: Object.freeze([
            Object.freeze({ tick: 1, yawOff: -1.8, pitchOff: 0.4, sideOff: -0.26, upOff: -0.12, subSound: true, subPitch: 1.22 }),
            Object.freeze({ tick: 3, yawOff: 1.8, pitchOff: -0.4, sideOff: 0.30, upOff: -0.08, subSound: true, subPitch: 1.16 }),
            Object.freeze({ tick: 5, yawOff: -1.2, pitchOff: -0.3, sideOff: -0.22, upOff: -0.06, subSound: true, subPitch: 1.24 }),
            Object.freeze({ tick: 7, yawOff: 1.2, pitchOff: 0.3, sideOff: 0.26, upOff: -0.12, subSound: true, subPitch: 1.12 })
        ])
    }),
    Object.freeze({
        name: "Crescent Cycle Release",
        openAnim: "animation.aethelgard.tsukumo.combo5",
        loopAnim: "animation.aethelgard.tsukumo.combo5",
        fpOpenAnim: "animation.aethelgard.tsukumo_view.combo5",
        fpLoopAnim: "animation.aethelgard.tsukumo_view.combo5",
        fxStateOpen: 5,
        fxStateLoop: 5,
        open: 8,
        close: 27,      // 1.35s responsive combo window
        poseTicks: 35,
        bufferFrom: 3,
        sound: "aethelgard.tsukumo.throw",
        pitch: 1.06,    // Resolves smoothly back into Combo 1's 1.00 pitch!
        shake: "0.09 0.16 rotational",
        shots: Object.freeze([
            Object.freeze({ tick: 2, yawOff: -7.5, pitchOff: -1.8, sideOff: -0.30, upOff: -0.06 }),
            Object.freeze({ tick: 3, yawOff: -2.5, pitchOff: 0.5, sideOff: -0.10, upOff: -0.04 }),
            Object.freeze({ tick: 4, yawOff: 2.5, pitchOff: 0.5, sideOff: 0.16, upOff: -0.02 }),
            Object.freeze({ tick: 5, yawOff: 7.5, pitchOff: -1.8, sideOff: 0.36, upOff: 0.04 })
        ])
    })
]);

// Runtime Maps
const combos = new Map();                  // playerId -> { player, index, isLoop, start, lastInput, queued, firedShots }
const idleGrips = new Set();               // playerIds currently in Tsukumo hold animation
const fxRigs = new Map();                  // playerId -> { entity, parity, state }
const activeNeedles = [];                  // In-flight & embedded 3D needle records
const recentHurtTick = new Map();          // entityId -> last observed hurt tick (for safe i-frame detection)
const lastTsukumoHitTick = new Map();      // entityId -> last tick hit by Tsukumo
const lastObservedNeedleDamage = new Map(); // entityId -> { tick, amount, defenseKey } from a native projectile hit outside hurt-time
const missingWhileMovingTicks = new Map(); // playerId -> consecutive ticks missing stack while moving (GUI closed)
const watchedContainerBlocks = new Map();  // key -> { dim, loc, expiresAt }
const watchedContainerEntities = new Map(); // entityId -> { entity, expiresAt }
let activeNeedleDamage;

// Estimate defenses for a hit that Bedrock cannot resolve as a native projectile.
const ARMOR_EQUIP_SLOTS = [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet].filter(Boolean);
const ARMOR_DEFENSE_POINTS = Object.freeze({
    "minecraft:leather_helmet": 1, "minecraft:leather_chestplate": 3, "minecraft:leather_leggings": 2, "minecraft:leather_boots": 1,
    "minecraft:golden_helmet": 2, "minecraft:golden_chestplate": 5, "minecraft:golden_leggings": 3, "minecraft:golden_boots": 1,
    "minecraft:chainmail_helmet": 2, "minecraft:chainmail_chestplate": 5, "minecraft:chainmail_leggings": 4, "minecraft:chainmail_boots": 1,
    "minecraft:iron_helmet": 2, "minecraft:iron_chestplate": 6, "minecraft:iron_leggings": 5, "minecraft:iron_boots": 2,
    "minecraft:turtle_helmet": 2,
    "minecraft:diamond_helmet": 3, "minecraft:diamond_chestplate": 8, "minecraft:diamond_leggings": 6, "minecraft:diamond_boots": 3,
    "minecraft:netherite_helmet": 3, "minecraft:netherite_chestplate": 8, "minecraft:netherite_leggings": 6, "minecraft:netherite_boots": 3,
    "aethelgard:susano_helmet": 6, "aethelgard:susano_chestplate": 16, "aethelgard:susano_leggings": 12, "aethelgard:susano_boots": 6
});

// View-aligned glow offsets for the settled poses and combos with a swing trail.
export const FP_COMBO_GLOW_ARCS = Object.freeze([
    // Combo 1: Crimson Flick
    Object.freeze({
        swingTicks: 7,
        hold: Object.freeze({ fwd: 0.86, right: -0.42, up: -0.26 })
    }),
    // Combo 2: Reverse Cross Sweep (Bottom-Left -> Mid-Right -> High-Right; shots at ticks 2, 3, 4)
    Object.freeze({
        swingTicks: 7,
        hold: Object.freeze({ fwd: 0.84, right: 0.50, up: 0.24 }),
        points: Object.freeze([
            Object.freeze({ fwd: 0.82, right: -0.44, up: -0.30 }), // tick 0: drop low-left
            Object.freeze({ fwd: 0.84, right: -0.46, up: -0.34 }), // tick 1: crouch coil
            Object.freeze({ fwd: 0.90, right: -0.26, up: -0.32 }), // tick 2: Shot 1 (-0.26 BL)
            Object.freeze({ fwd: 0.94, right: 0.14, up: -0.30 }),  // tick 3: Shot 2 (+0.06 C)
            Object.freeze({ fwd: 0.92, right: 0.44, up: 0.14 }),   // tick 4: Shot 3 (+0.34 TR)
            Object.freeze({ fwd: 0.86, right: 0.54, up: 0.28 }),   // tick 5: open overhead apex
            Object.freeze({ fwd: 0.84, right: 0.50, up: 0.24 })    // tick 6: settle high-right
        ])
    }),
    // Combo 3: Phantom Whip-Spin (High-Right -> Rear-Spin -> Front Right-to-Left Arc -> Low Ready; shots at ticks 3, 4, 5, 6)
    Object.freeze({
        swingTicks: 9,
        hold: Object.freeze({ fwd: 0.82, right: 0.34, up: -0.28 }),
        points: Object.freeze([
            Object.freeze({ fwd: 0.84, right: 0.52, up: 0.26 }),   // tick 0: high-right launch
            Object.freeze({ fwd: 0.82, right: 0.56, up: 0.30 }),   // tick 1: whip coil
            Object.freeze({ fwd: 0.88, right: 0.50, up: 0.22 }),   // tick 2: spin entry
            Object.freeze({ fwd: 0.94, right: 0.44, up: 0.10 }),   // tick 3: Shot 1 (+0.38 R)
            Object.freeze({ fwd: 0.96, right: 0.20, up: -0.28 }),  // tick 4: Shot 2 (+0.14 RC)
            Object.freeze({ fwd: 0.96, right: -0.20, up: -0.28 }), // tick 5: Shot 3 (-0.14 LC)
            Object.freeze({ fwd: 0.92, right: -0.44, up: -0.22 }), // tick 6: Shot 4 (-0.34 L)
            Object.freeze({ fwd: 0.86, right: -0.10, up: -0.34 }), // tick 7: whip into crouch
            Object.freeze({ fwd: 0.84, right: 0.26, up: -0.30 })   // tick 8: settle low-ready
        ])
    }),
    // Combo 4: Twin-Stream Flurry
    Object.freeze({
        swingTicks: 9,
        hold: Object.freeze({ fwd: 0.80, right: 0.14, up: -0.32 })
    }),
    // Combo 5: Crescent Cycle Release (Lower-Left -> Bottom Crescent -> Far-Right Windup; shots at ticks 2, 3, 4, 5)
    Object.freeze({
        swingTicks: 8,
        hold: Object.freeze({ fwd: 0.80, right: 0.52, up: -0.12 }),
        points: Object.freeze([
            Object.freeze({ fwd: 0.80, right: -0.32, up: -0.28 }), // tick 0: chest dip
            Object.freeze({ fwd: 0.84, right: -0.44, up: -0.28 }), // tick 1: coil low-left
            Object.freeze({ fwd: 0.92, right: -0.38, up: -0.26 }), // tick 2: Shot 1 (-0.30 L)
            Object.freeze({ fwd: 0.96, right: -0.12, up: -0.34 }), // tick 3: Shot 2 (-0.10 LC)
            Object.freeze({ fwd: 0.96, right: 0.22, up: -0.30 }),  // tick 4: Shot 3 (+0.16 RC)
            Object.freeze({ fwd: 0.92, right: 0.48, up: -0.14 }),  // tick 5: Shot 4 (+0.36 R)
            Object.freeze({ fwd: 0.84, right: 0.56, up: -0.06 }),  // tick 6: wide crescent apex
            Object.freeze({ fwd: 0.80, right: 0.52, up: -0.12 })   // tick 7: settle Combo 1 windup
        ])
    })
]);

const CONTAINER_INTERACT_BLOCKS = new Set([
    "minecraft:chest", "minecraft:trapped_chest", "minecraft:ender_chest", "minecraft:barrel",
    "minecraft:hopper", "minecraft:dropper", "minecraft:dispenser", "minecraft:furnace",
    "minecraft:lit_furnace", "minecraft:blast_furnace", "minecraft:lit_blast_furnace",
    "minecraft:smoker", "minecraft:lit_smoker", "minecraft:brewing_stand", "minecraft:crafter",
    "minecraft:shulker_box", "minecraft:undyed_shulker_box", "minecraft:decorated_pot",
    "minecraft:chiseled_bookshelf", "minecraft:jukebox", "minecraft:frame", "minecraft:glow_frame",
    "minecraft:composter", "minecraft:lectern"
]);

const ENTITY_HIT_RADII = Object.freeze({
    "minecraft:ghast": 2.05,
    "minecraft:ender_dragon": 2.40,
    "minecraft:ravager": 1.05,
    "minecraft:sniffer": 1.00,
    "minecraft:slime": 1.05,
    "minecraft:magma_cube": 1.05,
    "minecraft:iron_golem": 0.78,
    "minecraft:spider": 0.78,
    "minecraft:hoglin": 0.78,
    "minecraft:zoglin": 0.78,
    "minecraft:polar_bear": 0.78,
    "minecraft:horse": 0.75,
    "minecraft:panda": 0.72,
    "minecraft:wither": 0.72,
    "minecraft:warden": 0.65
});

// ========================================================
// UTILITY HELPERS
// ========================================================
function isEntityValid(entity) {
    try {
        return !!entity && (typeof entity.isValid === "function" ? entity.isValid() : entity.isValid !== false);
    } catch {
        return false;
    }
}

function removeEntitySafe(entity) {
    if (!entity) return;
    try {
        entity.remove();
    } catch {
        try { entity.triggerEvent("aethelgard:despawn"); } catch {}
    }
}

function normalizeYaw(angle) {
    if (!Number.isFinite(angle)) return 0;
    const wrapped = ((((angle + 180) % 360) + 360) % 360) - 180;
    return Math.max(-180, Math.min(180, wrapped));
}

function clampPitch(angle) {
    if (!Number.isFinite(angle)) return 0;
    return Math.max(-89.9, Math.min(89.9, angle));
}

function rotationFromVector(v) {
    const horiz = Math.hypot(v.x, v.z);
    return {
        x: clampPitch(-Math.atan2(v.y, horiz) * (180 / Math.PI)),
        y: normalizeYaw(-Math.atan2(v.x, v.z) * (180 / Math.PI))
    };
}

function directionFromYawPitch(yawDeg, pitchDeg) {
    const yaw = yawDeg * (Math.PI / 180);
    const pitch = pitchDeg * (Math.PI / 180);
    const cosP = Math.cos(pitch);
    return {
        x: -Math.sin(yaw) * cosP,
        y: -Math.sin(pitch),
        z: Math.cos(yaw) * cosP
    };
}

function normalizeVec(v) {
    const len = Math.hypot(v.x, v.y, v.z);
    if (len < 1e-6) return { x: 0, y: 0, z: 1 };
    return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function getRightVector(dir, yawDeg = undefined) {
    // World right vector for look direction `dir` (with up = (0, 1, 0)):
    // Forward = (-sin(yaw), 0, cos(yaw)) -> Right = (-cos(yaw), 0, -sin(yaw)) = (-dir.z, 0, dir.x) normalized.
    // At steep vertical aim (pitch near +-90 deg), use player yaw smoothly so the camera basis never flips.
    const flat = Math.hypot(dir.x, dir.z);
    if (flat < 1e-3) {
        if (Number.isFinite(yawDeg)) {
            const rad = yawDeg * (Math.PI / 180);
            return { x: -Math.cos(rad), y: 0, z: -Math.sin(rad) };
        }
        return { x: 1, y: 0, z: 0 };
    }
    return { x: -dir.z / flat, y: 0, z: dir.x / flat };
}

function getUpVector(dir, right) {
    // cross(right, dir) so right x forward = up? Wait:
    // dir = (0, 0, 1) [South], right = (-1, 0, 0) [West = right when facing South].
    // cross(dir, right) = (0*0 - 1*0, 1*(-1) - 0*0, 0) = (0, -1, 0) -> so up = cross(right, dir)!
    return normalizeVec({
        x: right.y * dir.z - right.z * dir.y,
        y: right.z * dir.x - right.x * dir.z,
        z: right.x * dir.y - right.y * dir.x
    });
}

function spawnParticleSafe(dim, id, loc) {
    try { dim.spawnParticle(id, loc); } catch {}
}

function playSoundNearby(dimension, soundId, location, { volume = 1.0, pitch = 1.0, maxDistance = 42 } = {}) {
    try {
        for (const listener of dimension.getPlayers({ location, maxDistance })) {
            try { listener.playSound(soundId, { location, volume, pitch }); } catch {}
        }
    } catch {
        try { dimension.playSound(soundId, location, { volume, pitch }); } catch {}
    }
}

function createTsukumoStack(amount) {
    const clamped = Math.max(1, Math.min(TSUKUMO_STACK_SIZE, Math.floor(amount)));
    const stack = new ItemStack(SUSANO_TSUKUMO, clamped);
    stack.lockMode = ItemLockMode.inventory;
    stack.keepOnDeath = true;
    return stack;
}

// ========================================================
// AMMO, RESERVE & SINGLE-SLOT TRACKING
// ========================================================
export function isTsukumoActive(player) {
    if (!isEntityValid(player)) return false;
    try {
        return player.getDynamicProperty(PROP_ACTIVE) === true;
    } catch {
        return false;
    }
}

export function getTsukumoReserve(player) {
    if (!isEntityValid(player)) return 0;
    try {
        const reserve = player.getDynamicProperty(PROP_RESERVE);
        if (Number.isFinite(reserve)) return Math.max(0, Math.min(TSUKUMO_INITIAL_RESERVE, Math.floor(reserve)));

        // Once the reserve changes, the new property stores the expanded balance.
        const legacyReserve = player.getDynamicProperty(PROP_LEGACY_RESERVE);
        if (!Number.isFinite(legacyReserve) || !isTsukumoActive(player)) return 0;
        const remaining = Math.max(0, Math.min(LEGACY_RESERVE_CAPACITY, Math.floor(legacyReserve)));
        return remaining + (TSUKUMO_INITIAL_RESERVE - LEGACY_RESERVE_CAPACITY);
    } catch {
        return 0;
    }
}

function setTsukumoReserve(player, value) {
    const clamped = Math.max(0, Math.min(TSUKUMO_INITIAL_RESERVE, Math.floor(value)));
    try { player.setDynamicProperty(PROP_RESERVE, clamped); } catch {}
    return clamped;
}

function getTrackedSlot(player) {
    try {
        const val = player.getDynamicProperty(PROP_SLOT);
        return Number.isInteger(val) && val >= 0 ? val : -1;
    } catch {
        return -1;
    }
}

function setTrackedSlot(player, slot) {
    try { player.setDynamicProperty(PROP_SLOT, Number.isInteger(slot) ? slot : -1); } catch {}
}

export function countTsukumoInInventory(player) {
    if (!isEntityValid(player)) return 0;
    let total = 0;
    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (inventory) {
        for (let slot = 0; slot < inventory.size; slot++) {
            try {
                const item = inventory.getItem(slot);
                if (item?.typeId === SUSANO_TSUKUMO) total += item.amount;
            } catch {}
        }
    }
    try {
        const offhand = player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Offhand);
        if (offhand?.typeId === SUSANO_TSUKUMO) total += offhand.amount;
    } catch {}
    return total;
}

export function hasTsukumoOrReserve(player) {
    if (!isEntityValid(player)) return false;
    return isTsukumoActive(player) || getTsukumoReserve(player) > 0 || countTsukumoInInventory(player) > 0;
}

export function holdingTsukumo(player) {
    try {
        return player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand)?.typeId === SUSANO_TSUKUMO;
    } catch {
        return false;
    }
}

export function grantTsukumo(player, slotIndex) {
    if (!isEntityValid(player)) return false;
    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (!inventory || !Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= inventory.size) return false;
    try {
        const stack = createTsukumoStack(TSUKUMO_STACK_SIZE);
        inventory.setItem(slotIndex, stack);
        player.setDynamicProperty(PROP_ACTIVE, true);
        setTsukumoReserve(player, TSUKUMO_INITIAL_RESERVE);
        setTrackedSlot(player, slotIndex);
        return true;
    } catch {
        return false;
    }
}

export function clearTsukumo(player) {
    if (!isEntityValid(player)) return 0;
    let removed = 0;
    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (inventory) {
        for (let slot = 0; slot < inventory.size; slot++) {
            try {
                const item = inventory.getItem(slot);
                if (item?.typeId === SUSANO_TSUKUMO) {
                    inventory.setItem(slot, undefined);
                    removed += item.amount;
                }
            } catch {}
        }
    }
    try {
        const equippable = player.getComponent("minecraft:equippable");
        const offhand = equippable?.getEquipment(EquipmentSlot.Offhand);
        if (offhand?.typeId === SUSANO_TSUKUMO) {
            equippable.setEquipment(EquipmentSlot.Offhand, undefined);
            removed += offhand.amount;
        }
    } catch {}
    try { player.setDynamicProperty(PROP_ACTIVE, false); } catch {}
    setTsukumoReserve(player, 0);
    setTrackedSlot(player, -1);
    missingWhileMovingTicks.delete(player.id);
    clearTsukumoCombo(player.id);
    removeFxRig(player.id);
    return removed;
}

function hasSusanoSwordInInventory(player) {
    if (!isEntityValid(player)) return false;
    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (inventory) {
        for (let slot = 0; slot < inventory.size; slot++) {
            try {
                if (inventory.getItem(slot)?.typeId === SUSANO_SWORD) return true;
            } catch {}
        }
    }
    try {
        if (player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Offhand)?.typeId === SUSANO_SWORD) {
            return true;
        }
    } catch {}
    return false;
}

function hasAmmoAvailable(player) {
    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (!inventory) return false;
    const slot = findTsukumoSlot(player, inventory);
    if (slot !== -1) {
        const stack = inventory.getItem(slot);
        return !!stack && stack.typeId === SUSANO_TSUKUMO && stack.amount >= 1;
    }
    return isTsukumoActive(player) && getTsukumoReserve(player) > 0 && findSafeRefillSlot(player, inventory) !== -1;
}

function playRefillFeedback(player) {
    try {
        const dim = player.dimension;
        const head = player.getHeadLocation();
        const dir = normalizeVec(player.getViewDirection());
        const yaw = player.getRotation?.()?.y;
        const right = getRightVector(dir, yaw);
        const up = getUpVector(dir, right);
        const handLoc = {
            x: head.x + dir.x * 0.72 + right.x * 0.34 + up.x * -0.24,
            y: head.y + dir.y * 0.72 + right.y * 0.34 + up.y * -0.24,
            z: head.z + dir.z * 0.72 + right.z * 0.34 + up.z * -0.24
        };
        spawnParticleSafe(dim, "aethelgard:tsukumo_refill_flash", handLoc);
        spawnParticleSafe(dim, "aethelgard:tsukumo_held_glow", handLoc);
        playSoundNearby(dim, "aethelgard.tsukumo.refill", handLoc, { volume: 0.95, pitch: 1.05, maxDistance: 24 });
        try { player.playSound("block.amethyst_cluster.chime", { volume: 0.45, pitch: 1.55 }); } catch {}
    } catch {}
}

function findTsukumoSlot(player, inventory) {
    const selected = player.selectedSlotIndex;
    if (selected >= 0 && selected < inventory.size && inventory.getItem(selected)?.typeId === SUSANO_TSUKUMO) {
        return selected;
    }
    const tracked = getTrackedSlot(player);
    if (tracked >= 0 && tracked < inventory.size && inventory.getItem(tracked)?.typeId === SUSANO_TSUKUMO) {
        return tracked;
    }
    for (let slot = 0; slot < inventory.size; slot++) {
        if (inventory.getItem(slot)?.typeId === SUSANO_TSUKUMO) return slot;
    }
    return -1;
}

function findSafeRefillSlot(player, inventory) {
    const tracked = getTrackedSlot(player);
    if (tracked >= 0 && tracked < inventory.size && !inventory.getItem(tracked)) {
        return tracked;
    }
    const selected = player.selectedSlotIndex;
    if (selected >= 0 && selected < inventory.size && !inventory.getItem(selected)) {
        return selected;
    }
    for (let slot = 0; slot < inventory.size; slot++) {
        if (!inventory.getItem(slot)) return slot;
    }
    return -1;
}

// Consumes EXACTLY 1 needle for 1 spawned projectile, handling 64-chunk auto-refill atomically in the exact same slot!
function consumeOneNeedle(player) {
    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (!inventory) return { ok: false, refilled: false, depleted: false };

    let slot = findTsukumoSlot(player, inventory);
    if (slot === -1) {
        const reserve = getTsukumoReserve(player);
        if (!isTsukumoActive(player) || reserve <= 0) {
            return { ok: false, refilled: false, depleted: true };
        }
        const targetSlot = findSafeRefillSlot(player, inventory);
        if (targetSlot === -1) return { ok: false, refilled: false, depleted: false };
        const refillAmount = Math.min(TSUKUMO_STACK_SIZE, reserve);
        const newReserve = setTsukumoReserve(player, reserve - refillAmount);
        inventory.setItem(targetSlot, createTsukumoStack(refillAmount));
        setTrackedSlot(player, targetSlot);
        playRefillFeedback(player);
        slot = targetSlot;
        // Now continue below to consume 1 needle from the freshly refilled stack
        void newReserve;
    }

    const stack = inventory.getItem(slot);
    if (!stack || stack.typeId !== SUSANO_TSUKUMO || stack.amount < 1) {
        return { ok: false, refilled: false, depleted: false };
    }

    setTrackedSlot(player, slot);
    const nextAmount = stack.amount - 1;

    if (nextAmount > 0) {
        stack.amount = nextAmount;
        stack.lockMode = ItemLockMode.inventory;
        stack.keepOnDeath = true;
        inventory.setItem(slot, stack);
        return { ok: true, refilled: false, depleted: false, remainingInSlot: nextAmount, reserve: getTsukumoReserve(player) };
    }

    // Slot reached 0! Check reserve for instant 64-needle auto-refill into the EXACT SAME slot.
    const reserve = getTsukumoReserve(player);
    if (reserve > 0) {
        const refillAmount = Math.min(TSUKUMO_STACK_SIZE, reserve);
        const newReserve = setTsukumoReserve(player, reserve - refillAmount);
        inventory.setItem(slot, createTsukumoStack(refillAmount));
        setTrackedSlot(player, slot);
        playRefillFeedback(player);
        return { ok: true, refilled: true, depleted: false, remainingInSlot: refillAmount, reserve: newReserve };
    }

    // The stack and reserve are exhausted.
    inventory.setItem(slot, undefined);
    return { ok: true, refilled: false, depleted: true, remainingInSlot: 0, reserve: 0 };
}

// Enforces 1-slot invariant, tracks moved hotbar slots, blocks offhand/splitting, recovers lost stacks safely, and prevents rogue items.
export function enforceTsukumoInventory(player) {
    if (!isEntityValid(player)) return;
    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (!inventory) return;
    const equippable = player.getComponent("minecraft:equippable");
    const active = isTsukumoActive(player);

    const foundSlots = [];
    let offhandItem = null;
    let offhandAmount = 0;
    try {
        const offhand = equippable?.getEquipment(EquipmentSlot.Offhand);
        if (offhand?.typeId === SUSANO_TSUKUMO) {
            offhandItem = offhand;
            offhandAmount = offhand.amount;
        }
    } catch {}

    for (let slot = 0; slot < inventory.size; slot++) {
        try {
            const item = inventory.getItem(slot);
            if (item?.typeId === SUSANO_TSUKUMO) {
                foundSlots.push({ slot, item });
            }
        } catch {}
    }

    if (!active) {
        for (const entry of foundSlots) {
            try { inventory.setItem(entry.slot, undefined); } catch {}
        }
        if (offhandItem) {
            try { equippable.setEquipment(EquipmentSlot.Offhand, undefined); } catch {}
        }
        missingWhileMovingTicks.delete(player.id);
        return;
    }

    if (foundSlots.length === 0) {
        if (offhandAmount > 0) {
            missingWhileMovingTicks.delete(player.id);
            const targetSlot = findSafeRefillSlot(player, inventory);
            if (targetSlot !== -1) {
                // Only clear offhand AFTER placing safely into an empty inventory slot (zero needle loss!)
                try {
                    inventory.setItem(targetSlot, createTsukumoStack(Math.min(TSUKUMO_STACK_SIZE, offhandAmount)));
                    equippable.setEquipment(EquipmentSlot.Offhand, undefined);
                    setTrackedSlot(player, targetSlot);
                } catch {}
            } else if (offhandItem && (offhandItem.lockMode !== ItemLockMode.inventory || !offhandItem.keepOnDeath)) {
                // Inventory is 100% full: keep stack protected in offhand until a slot opens rather than deleting it!
                try {
                    offhandItem.lockMode = ItemLockMode.inventory;
                    offhandItem.keepOnDeath = true;
                    equippable.setEquipment(EquipmentSlot.Offhand, offhandItem);
                } catch {}
            }
            return;
        }

        const reserve = getTsukumoReserve(player);
        if (reserve <= 0) {
            missingWhileMovingTicks.delete(player.id);
            // Clear the Tsukumo state after the sword, armor, and needles are gone.
            if (!hasSusanoSwordInInventory(player) && !hasSusanoArmor(player)) {
                clearTsukumo(player);
            }
            return;
        }

        // Safe recovery from permanent lockout (e.g. /clear) ONLY while actively moving (GUI cursor drag is stationary)
        let moving = false;
        try {
            const vel = player.getVelocity();
            const horizSpeed = Math.hypot(vel?.x ?? 0, vel?.z ?? 0);
            moving = !!player.isSprinting || !!player.isJumping || horizSpeed > 0.08;
        } catch {}

        if (moving) {
            const ticks = (missingWhileMovingTicks.get(player.id) ?? 0) + 1;
            if (ticks >= 10) {
                const targetSlot = findSafeRefillSlot(player, inventory);
                if (targetSlot !== -1) {
                    const refillAmount = Math.min(TSUKUMO_STACK_SIZE, reserve);
                    setTsukumoReserve(player, reserve - refillAmount);
                    inventory.setItem(targetSlot, createTsukumoStack(refillAmount));
                    setTrackedSlot(player, targetSlot);
                    playRefillFeedback(player);
                    missingWhileMovingTicks.delete(player.id);
                }
            } else {
                missingWhileMovingTicks.set(player.id, ticks);
            }
        } else {
            missingWhileMovingTicks.delete(player.id);
        }
        return;
    }

    missingWhileMovingTicks.delete(player.id);

    // Exactly 1 stack in inventory (normal case): track slot movements & keep lock/keepOnDeath intact
    if (foundSlots.length === 1 && offhandAmount === 0) {
        const { slot, item } = foundSlots[0];
        if (getTrackedSlot(player) !== slot) {
            setTrackedSlot(player, slot);
        }
        if (item.lockMode !== ItemLockMode.inventory || !item.keepOnDeath) {
            item.lockMode = ItemLockMode.inventory;
            item.keepOnDeath = true;
            try { inventory.setItem(slot, item); } catch {}
        }
        return;
    }

    // Multiple stacks (player split stack inside inventory) or offhand merge -> collapse strictly back into 1 slot!
    if (offhandItem) {
        try { equippable.setEquipment(EquipmentSlot.Offhand, undefined); } catch {}
    }
    const selected = player.selectedSlotIndex;
    const tracked = getTrackedSlot(player);
    let primary = foundSlots.find(e => e.slot === selected)
        ?? foundSlots.find(e => e.slot !== tracked)
        ?? foundSlots[0];

    let combined = offhandAmount;
    for (const entry of foundSlots) {
        combined += entry.item.amount;
        if (entry.slot !== primary.slot) {
            try { inventory.setItem(entry.slot, undefined); } catch {}
        }
    }

    const inSlot = Math.min(TSUKUMO_STACK_SIZE, combined);
    const overflow = Math.max(0, combined - TSUKUMO_STACK_SIZE);
    if (overflow > 0) {
        setTsukumoReserve(player, getTsukumoReserve(player) + overflow);
    }
    try {
        inventory.setItem(primary.slot, createTsukumoStack(inSlot));
        setTrackedSlot(player, primary.slot);
    } catch {}
}

export function enforceTsukumoLock(player, previousSlot) {
    if (!activeCasting.has(player.id)) return;
    const inventory = player.getComponent("minecraft:inventory")?.container;
    const selected = player.selectedSlotIndex;
    if (inventory?.getItem(selected)?.typeId !== SUSANO_TSUKUMO) return;

    clearTsukumoCombo(player.id);
    if (Number.isInteger(previousSlot) && previousSlot >= 0 && previousSlot < 9 &&
        previousSlot !== selected && inventory.getItem(previousSlot)?.typeId !== SUSANO_TSUKUMO) {
        player.selectedSlotIndex = previousSlot;
        return;
    }
    let fallback = -1;
    for (let offset = 1; offset < 9; offset++) {
        const slot = (selected + offset) % 9;
        const item = inventory.getItem(slot);
        if (item?.typeId === CATALYST_ID) {
            player.selectedSlotIndex = slot;
            return;
        }
        if (fallback === -1 && item?.typeId !== SUSANO_TSUKUMO) fallback = slot;
    }
    if (fallback !== -1) player.selectedSlotIndex = fallback;
}

// ========================================================
// SYNCED FX RIG & GRIP ANIMATION MANAGEMENT
// ========================================================
function removeFxRig(playerId) {
    const entry = fxRigs.get(playerId);
    fxRigs.delete(playerId);
    if (entry?.entity) removeEntitySafe(entry.entity);
}

function ensureFxRig(player) {
    let entry = fxRigs.get(player.id);
    if (entry && isEntityValid(entry.entity) && entry.entity.dimension.id === player.dimension.id) {
        return { entry, created: false };
    }
    const prevParity = entry?.parity ?? false;
    if (entry?.entity) removeEntitySafe(entry.entity);
    try {
        const entity = player.dimension.spawnEntity(TSUKUMO_FX_ID, player.location, {
            initialRotation: normalizeYaw(player.getRotation().y)
        });
        entry = { entity, parity: prevParity, state: 0 };
        fxRigs.set(player.id, entry);
        return { entry, created: true };
    } catch {
        fxRigs.delete(player.id);
        return { entry: null, created: false };
    }
}

function setFxRigState(player, stateValue, flipParity = false) {
    const { entry } = ensureFxRig(player);
    if (!entry || !isEntityValid(entry.entity)) return;
    if (flipParity) entry.parity = !entry.parity;
    entry.state = stateValue;
    try {
        entry.entity.setProperty("aethelgard:tsukumo_parity", entry.parity);
        entry.entity.setProperty("aethelgard:tsukumo_state", stateValue);
    } catch {}
}

function emitFirstPersonTsukumoGlow(player, combo, tick) {
    try {
        const nowTick = system.currentTick || 0;
        const stage = combo ? TSUKUMO_COMBO_STAGES[combo.index] : null;
        const elapsed = combo ? (nowTick - combo.start) : -1;
        const inCombo = !!combo && !!stage && elapsed >= 0 && elapsed < stage.poseTicks;

        let offset = null;
        if (inCombo) {
            const arc = FP_COMBO_GLOW_ARCS[combo.index];
            if (elapsed < arc.swingTicks) {
                offset = arc.points?.[elapsed];
            } else if (tick % 4 === 0) {
                offset = arc.hold;
            }
        } else if (tick % 4 === 0) {
            const phase = Math.floor(tick / 4) % 2;
            offset = phase === 0
                ? { fwd: 0.80, right: 0.38, up: -0.26 }
                : { fwd: 0.92, right: 0.37, up: -0.18 };
        }
        if (!offset) return;

        const head = player.getHeadLocation();
        const dir = normalizeVec(player.getViewDirection());
        const yaw = player.getRotation?.()?.y;
        const right = getRightVector(dir, yaw);
        const up = getUpVector(dir, right);
        let leadX = 0;
        let leadY = 0;
        let leadZ = 0;
        try {
            const vel = player.getVelocity?.();
            if (vel && Number.isFinite(vel.x) && Number.isFinite(vel.y) && Number.isFinite(vel.z)) {
                const speed = Math.hypot(vel.x, vel.y, vel.z);
                if (speed > 0.04) {
                    const scale = Math.min(0.32, speed * 1.1) / speed;
                    leadX = vel.x * scale;
                    leadY = vel.y * scale * 0.4;
                    leadZ = vel.z * scale;
                }
            }
        } catch {}
        const fpGlowLoc = {
            x: head.x + leadX + dir.x * offset.fwd + right.x * offset.right + up.x * offset.up,
            y: head.y + leadY + dir.y * offset.fwd + right.y * offset.right + up.y * offset.up,
            z: head.z + leadZ + dir.z * offset.fwd + right.z * offset.right + up.z * offset.up
        };
        spawnParticleSafe(player.dimension, "aethelgard:tsukumo_trail_mote", fpGlowLoc);
    } catch {}
}

export function updateTsukumoGrip(player, mainhand, tick = 0) {
    const alive = (player.getComponent("minecraft:health")?.currentValue ?? 0) > 0;
    if (!alive || activeCasting.has(player.id) || mainhand?.typeId !== SUSANO_TSUKUMO) {
        idleGrips.delete(player.id);
        removeFxRig(player.id);
        return;
    }

    // Keep the invisible crimson glow rig locked to the player across BOTH idle and combo phases
    const { entry: rigEntry, created: rigCreated } = ensureFxRig(player);
    if (rigEntry && isEntityValid(rigEntry.entity)) {
        try {
            rigEntry.entity.teleport(player.location, {
                rotation: { x: 0, y: normalizeYaw(player.getRotation().y) }
            });
        } catch {
            removeFxRig(player.id);
        }
    }

    const combo = combos.get(player.id);
    // If FX rig respawned mid-combo (e.g. chunk reload or failsafe timer), immediately re-sync active combo state!
    if (rigCreated && combo) {
        const stage = TSUKUMO_COMBO_STAGES[combo.index];
        if (system.currentTick - combo.start < stage.poseTicks) {
            const activeFxState = combo.isLoop ? stage.fxStateLoop : stage.fxStateOpen;
            setFxRigState(player, activeFxState, false);
        }
    }

    // Follow the current pose with a glow at the edge of the first-person view.
    emitFirstPersonTsukumoGlow(player, combo, tick);

    if (combo && system.currentTick - combo.start < TSUKUMO_COMBO_STAGES[combo.index].poseTicks) {
        return;
    }

    if (rigEntry && rigEntry.state !== 0) {
        setFxRigState(player, 0, false);
    }

    if (idleGrips.has(player.id)) return;
    try {
        player.playAnimation("animation.aethelgard.tsukumo.hold_tp", {
            controller: POSE_CONTROLLER,
            stopExpression: UNEQUIPPED,
            blendOutTime: 0
        });
    } catch {}
    try {
        player.playAnimation("animation.aethelgard.tsukumo.hold_fp", {
            controller: FIRST_PERSON_POSE_CONTROLLER,
            players: [player],
            stopExpression: UNEQUIPPED,
            blendOutTime: 0
        });
    } catch {}
    idleGrips.add(player.id);
}

export function clearTsukumoCombo(playerId, resetGrip = true) {
    if (resetGrip) idleGrips.delete(playerId);
    combos.delete(playerId);
    const rigEntry = fxRigs.get(playerId);
    if (rigEntry && isEntityValid(rigEntry.entity)) {
        try {
            rigEntry.state = 0;
            rigEntry.entity.setProperty("aethelgard:tsukumo_state", 0);
        } catch {}
    }
}

// ========================================================
// PER-NEEDLE DAMAGE AND HURT-TIME RECOVERY
// ========================================================
function clampObservedNeedleDamage(amount) {
    if (!Number.isFinite(amount) || amount <= 0) return 0;
    return Math.max(0.05, Math.min(TSUKUMO_NEEDLE_DAMAGE, Math.round(amount * 1000) / 1000));
}

function getTargetDefenseSnapshot(target) {
    const susanoPieces = target?.typeId === "minecraft:player" ? countSusanoArmorPieces(target) : 0;
    let resAmp = -1;
    try {
        const res = target.getEffect?.("resistance");
        if (res && Number.isFinite(res.amplifier)) resAmp = res.amplifier;
    } catch {}
    let armorPts = 0;
    let epf = 0;
    try {
        const equippable = target.getComponent?.("minecraft:equippable");
        if (equippable) {
            for (const slot of ARMOR_EQUIP_SLOTS) {
                const item = equippable.getEquipment(slot);
                if (!item) continue;
                armorPts += ARMOR_DEFENSE_POINTS[item.typeId] ?? 0;
                try {
                    const ench = item.getComponent?.("minecraft:enchantable");
                    if (ench) {
                        epf += (ench.getEnchantment("minecraft:protection")?.level ?? 0);
                        epf += (ench.getEnchantment("minecraft:projectile_protection")?.level ?? 0) * 2;
                    }
                } catch {}
            }
        }
    } catch {}
    return {
        susanoPieces,
        resAmp,
        armorPts,
        epf,
        key: `${susanoPieces}:${resAmp}:${armorPts}:${epf}`
    };
}

function computeEffectiveFallbackDamage(target, baseDamage, defense = getTargetDefenseSnapshot(target)) {
    if (defense.resAmp >= 4) return 0; // Resistance V+ = 100% immune
    let damage = baseDamage;
    if (defense.susanoPieces > 0) {
        const toughnessReduction = getSusanoArmorMitigation(target);
        // Match susano_armor.js exact rounding: Math.max(1, Math.round(raw * (1 - reduction) * 10) / 10)
        damage = Math.max(1, Math.round(damage * (1 - toughnessReduction) * 10) / 10);
    }
    const effectiveArmorPts = Math.max(defense.armorPts, defense.susanoPieces * 5);
    if (effectiveArmorPts > 0) {
        const armorReduction = Math.min(0.80, effectiveArmorPts * 0.04);
        damage *= (1 - armorReduction);
    }
    if (defense.epf > 0) {
        const enchantReduction = Math.min(0.80, defense.epf * 0.04);
        damage *= (1 - enchantReduction);
    }
    if (defense.resAmp >= 0) {
        const resReduction = Math.min(1.0, (defense.resAmp + 1) * 0.20);
        damage *= (1 - resReduction);
    }
    if (damage <= 0) return 0;
    return Math.max(0.05, Math.round(damage * 1000) / 1000);
}

function resolveIFrameDamage(target, nowTick, defense = getTargetDefenseSnapshot(target)) {
    if (defense.resAmp >= 4) return 0;
    const observed = lastObservedNeedleDamage.get(target.id);
    if (observed && (nowTick - observed.tick) <= 15 && observed.defenseKey === defense.key && observed.amount > 0) {
        return observed.amount;
    }
    return computeEffectiveFallbackDamage(target, TSUKUMO_NEEDLE_DAMAGE, defense);
}

function getAbsorption(target) {
    try {
        const points = target.getComponent("minecraft:absorption")?.currentValue;
        if (Number.isFinite(points)) return { points, unmeasured: false };
    } catch { /* The current shield balance may not be exposed. */ }
    return { points: 0, unmeasured: !!target.getEffect("absorption") };
}

function damageAttacker(attacker, target) {
    try {
        if (isEntityValid(attacker) && attacker.dimension.id === target.dimension.id) return attacker;
    } catch { /* The needle can outlive its owner's presence in the dimension. */ }
    return undefined;
}

function getHeldTotems(target) {
    if (target.typeId !== "minecraft:player") return 0;
    const equipment = target.getComponent("minecraft:equippable");
    let count = 0;
    for (const slot of [EquipmentSlot.Offhand, EquipmentSlot.Mainhand]) {
        if (equipment?.getEquipment(slot)?.typeId === "minecraft:totem_of_undying") count++;
    }
    return count;
}

function isFacingNeedleWithShield(target, flightDir) {
    if (target.typeId !== "minecraft:player" || !target.isSneaking) return false;
    const equipment = target.getComponent("minecraft:equippable");
    if (equipment?.getEquipment(EquipmentSlot.Offhand)?.typeId !== "minecraft:shield" &&
        equipment?.getEquipment(EquipmentSlot.Mainhand)?.typeId !== "minecraft:shield") return false;
    const facing = target.getViewDirection();
    return facing.x * flightDir.x + facing.z * flightDir.z <= 0;
}

function matchesNeedleDamage(hit, target, source) {
    return !!hit && hit.targetId === target.id && hit.cause === source?.cause &&
        hit.attackerId === source?.damagingEntity?.id;
}

function wasDamageCancelled(event) {
    try { return event?.cancel === true || event?.damage <= 0; }
    catch { return false; }
}

function attemptNeedleDamage(attacker, target, health, amount, cause) {
    const before = health.currentValue;
    const absorption = getAbsorption(target);
    const totems = before <= amount ? getHeldTotems(target) : 0;
    const hit = { targetId: target.id, attackerId: attacker?.id, cause, damage: 0, cancelled: false };
    const previous = activeNeedleDamage;
    activeNeedleDamage = hit;
    let accepted = false;
    try {
        accepted = cause === EntityDamageCause.projectile
            ? applyTsukumoProjectileDamage(target, amount, attacker)
            : target.applyDamage(amount, { cause, damagingEntity: attacker });
    } catch { /* Check what reached the target even if the native call failed. */ }
    finally { activeNeedleDamage = previous; }

    const available = isEntityValid(target);
    const after = available ? health.currentValue : (accepted ? 0 : before);
    const absorbed = absorption.points > 0 && available
        ? Math.max(0, absorption.points - getAbsorption(target).points) : 0;
    const healthLost = Math.max(0, before - after);
    const applied = Math.min(amount, absorption.unmeasured
        ? Math.max(hit.damage, healthLost) : healthLost + absorbed);
    // When the shield balance isn't exposed, an accepted hit with the effect
    // active can have spent yellow hearts without changing the health attribute.
    const mayHaveAbsorbed = accepted && absorption.unmeasured && applied + DAMAGE_TOLERANCE < amount;
    return {
        applied,
        mayHaveAbsorbed,
        cancelled: hit.cancelled || wasDamageCancelled(hit.beforeEvent),
        usedTotem: totems > 0 && available && getHeldTotems(target) < totems,
        ended: !available || after <= 0
    };
}

function applyRemainingHealthDamage(target, health, amount, flightDir) {
    const before = health.currentValue;
    if (before <= 0 || (before <= amount && getHeldTotems(target) > 0)) return false;
    const after = Math.max(0, before - amount);
    try {
        if (health.setCurrentValue(after) === false) return false;
    } catch { return false; }
    if (!isEntityValid(target)) return true;
    const remainingHealth = health.currentValue;
    if (remainingHealth >= before) return false;
    try {
        if (remainingHealth <= 0) target.kill();
        else {
            const flat = Math.hypot(flightDir.x, flightDir.z);
            if (flat > 0.001) {
                target.applyKnockback({ x: flightDir.x / flat * 0.16, z: flightDir.z / flat * 0.16 }, 0.05);
            }
        }
    } catch { /* Damage was applied before knockback or death feedback. */ }
    return true;
}

function applyTsukumoNeedleDamage(owner, target, flightDir) {
    if (!isEntityValid(target) || isProtectedPlayer(target) || target.hasTag("no_pvp")) return false;
    if (target.typeId === "minecraft:player" && world.gameRules?.pvp === false) return false;
    const health = target.getComponent("minecraft:health");
    if (!(health?.currentValue > 0)) return false;
    if (target.typeId === "minecraft:wither" && health.currentValue <= health.effectiveMax * 0.5) return false;

    const defense = getTargetDefenseSnapshot(target);
    if (defense.resAmp >= 4) return false;
    const attacker = damageAttacker(owner, target);
    const targetId = target.id;
    const nowTick = system.currentTick;
    const needleHurtTime = nowTick - (lastTsukumoHitTick.get(targetId) ?? -Infinity) <= HURT_TIME_TICKS;
    const hurtTime = needleHurtTime || nowTick - (recentHurtTick.get(targetId) ?? -Infinity) <= HURT_TIME_TICKS;
    const blocking = isFacingNeedleWithShield(target, flightDir);
    const expected = resolveIFrameDamage(target, nowTick, defense);
    let applied = 0;

    if (!needleHurtTime || blocking) {
        const primary = attemptNeedleDamage(attacker, target, health, TSUKUMO_NEEDLE_DAMAGE, EntityDamageCause.projectile);
        if (primary.cancelled) return false;
        applied = primary.applied;
        if (applied > 0 || primary.mayHaveAbsorbed || primary.usedTotem) {
            if (!primary.ended) lastTsukumoHitTick.set(targetId, nowTick);
            if (!hurtTime && applied > 0 && !primary.mayHaveAbsorbed && !primary.usedTotem && !primary.ended) {
                lastObservedNeedleDamage.set(targetId, {
                    tick: nowTick, amount: clampObservedNeedleDamage(applied), defenseKey: defense.key
                });
            }
            if (!hurtTime || primary.mayHaveAbsorbed || primary.usedTotem || primary.ended ||
                applied + DAMAGE_TOLERANCE >= expected) return true;
        }
        if (blocking || primary.ended) return applied > 0;
    }

    // One needle owns the remainder. Native damage can be rejected or partially
    // applied during hurt-time even when the hurt event has not reached script yet.
    const missing = expected - applied;
    const followup = attemptNeedleDamage(attacker, target, health, missing, EntityDamageCause.override);
    if (followup.cancelled) return applied > 0;
    const remaining = missing - followup.applied;
    let resolved = followup.applied > 0 || followup.mayHaveAbsorbed || followup.usedTotem;
    if (remaining > DAMAGE_TOLERANCE && !followup.ended &&
        !followup.mayHaveAbsorbed && !followup.usedTotem) {
        resolved = applyRemainingHealthDamage(target, health, remaining, flightDir) || resolved;
    }
    if (resolved && isEntityValid(target) && health.currentValue > 0) lastTsukumoHitTick.set(targetId, nowTick);
    return resolved || applied > 0;
}

// ========================================================
// 3D PROJECTILE LAUNCH, FLIGHT, IMPACT & EMBED LIFECYCLE
// ========================================================
function computeAimConvergencePoint(player, head, viewDir) {
    try {
        const hit = player.dimension.getBlockFromRay(head, viewDir, {
            maxDistance: AIM_CONVERGE_DISTANCE,
            includePassableBlocks: false,
            includeLiquidBlocks: false
        });
        if (hit && hit.block && hit.block.typeId !== SUSANO_LIGHT) {
            const worldHit = {
                x: hit.block.location.x + hit.faceLocation.x,
                y: hit.block.location.y + hit.faceLocation.y,
                z: hit.block.location.z + hit.faceLocation.z
            };
            const dist = Math.hypot(worldHit.x - head.x, worldHit.y - head.y, worldHit.z - head.z);
            if (dist >= 2.2) return worldHit;
        }
    } catch {}
    return {
        x: head.x + viewDir.x * AIM_CONVERGE_DISTANCE,
        y: head.y + viewDir.y * AIM_CONVERGE_DISTANCE,
        z: head.z + viewDir.z * AIM_CONVERGE_DISTANCE
    };
}

function rotateDirectionByAngles(baseDir, yawOffsetDeg, pitchOffsetDeg) {
    const baseRot = rotationFromVector(baseDir);
    return directionFromYawPitch(
        normalizeYaw(baseRot.y + yawOffsetDeg),
        clampPitch(baseRot.x + pitchOffsetDeg)
    );
}

function trimEmbeddedCap() {
    let embeddedCount = 0;
    for (const rec of activeNeedles) {
        if (rec.state === "embedded") embeddedCount++;
    }
    if (embeddedCount < MAX_EMBEDDED_NEEDLES) return;
    for (const rec of activeNeedles) {
        if (rec.state === "embedded") {
            startNeedleDissolve(rec);
            break;
        }
    }
}

function startNeedleDissolve(rec) {
    if (rec.state === "dissolving") return;
    rec.state = "dissolving";
    rec.stateTicks = 0;
    if (isEntityValid(rec.entity)) {
        try { rec.entity.setProperty("aethelgard:dissolving", true); } catch {}
        spawnParticleSafe(rec.dimension, "aethelgard:tsukumo_dissolve", rec.loc);
        playSoundNearby(rec.dimension, "aethelgard.tsukumo.dissolve", rec.loc, {
            volume: 0.45,
            pitch: 0.95 + Math.random() * 0.2,
            maxDistance: 18
        });
    }
}

function spawnTsukumoNeedle(player, shotSpec) {
    if (!isEntityValid(player)) return false;

    // Verify ammo availability BEFORE attempting entity spawn (consumption commits only after spawn succeeds!)
    if (!hasAmmoAvailable(player)) return false;

    const dim = player.dimension;
    const head = player.getHeadLocation();
    const viewDir = normalizeVec(player.getViewDirection());
    const right = getRightVector(viewDir, player.getRotation?.()?.y);
    const up = getUpVector(viewDir, right);

    // Spawn slightly ahead & aligned with the swinging hand side/elevation, clamped against immediate walls!
    let spawnLoc = {
        x: head.x + viewDir.x * 0.52 + right.x * (shotSpec.sideOff ?? 0.22) + up.x * (shotSpec.upOff ?? -0.10),
        y: head.y + viewDir.y * 0.52 + right.y * (shotSpec.sideOff ?? 0.22) + up.y * (shotSpec.upOff ?? -0.10),
        z: head.z + viewDir.z * 0.52 + right.z * (shotSpec.sideOff ?? 0.22) + up.z * (shotSpec.upOff ?? -0.10)
    };
    try {
        const muzzleVec = { x: spawnLoc.x - head.x, y: spawnLoc.y - head.y, z: spawnLoc.z - head.z };
        const muzzleDist = Math.hypot(muzzleVec.x, muzzleVec.y, muzzleVec.z);
        if (muzzleDist > 0.05) {
            const muzzleDir = { x: muzzleVec.x / muzzleDist, y: muzzleVec.y / muzzleDist, z: muzzleVec.z / muzzleDist };
            const wallCheck = dim.getBlockFromRay(head, muzzleDir, {
                maxDistance: muzzleDist + 0.15,
                includePassableBlocks: false,
                includeLiquidBlocks: false
            });
            if (wallCheck && wallCheck.block && !wallCheck.block.isAir && wallCheck.block.typeId !== SUSANO_LIGHT) {
                spawnLoc = {
                    x: head.x + viewDir.x * 0.18,
                    y: head.y + viewDir.y * 0.18 - 0.06,
                    z: head.z + viewDir.z * 0.18
                };
            }
        }
    } catch {}

    // Converge neatly toward true crosshair target, then apply combo formation angle
    const targetPoint = computeAimConvergencePoint(player, head, viewDir);
    const aimDir = normalizeVec({
        x: targetPoint.x - spawnLoc.x,
        y: targetPoint.y - spawnLoc.y,
        z: targetPoint.z - spawnLoc.z
    });
    const launchDir = rotateDirectionByAngles(aimDir, shotSpec.yawOff ?? 0, shotSpec.pitchOff ?? 0);
    const rot = rotationFromVector(launchDir);

    let entity;
    try {
        entity = dim.spawnEntity(TSUKUMO_NEEDLE_ID, spawnLoc, { initialRotation: rot.y });
        entity.setProperty("aethelgard:yaw", rot.y);
        entity.setProperty("aethelgard:pitch", rot.x);
        entity.setProperty("aethelgard:embedded", false);
        entity.setProperty("aethelgard:dissolving", false);
    } catch {
        if (entity) removeEntitySafe(entity);
        return false;
    }

    // Strict atomic 1:1 ammo consumption AFTER projectile entity is confirmed spawned!
    const consumed = consumeOneNeedle(player);
    if (!consumed.ok) {
        removeEntitySafe(entity);
        return false;
    }

    if (activeNeedles.length >= MAX_ACTIVE_PROJECTILES) {
        const oldest = activeNeedles.shift();
        if (oldest?.entity) removeEntitySafe(oldest.entity);
    }

    // Immediate muzzle crimson flash so launch feels instantaneous in FP & TP
    spawnParticleSafe(dim, "aethelgard:tsukumo_trail_mote", spawnLoc);

    activeNeedles.push({
        entity,
        owner: player,
        ownerId: player.id,
        dimension: dim,
        dimensionId: dim.id,
        loc: { ...spawnLoc },
        vel: {
            x: launchDir.x * NEEDLE_SPEED,
            y: launchDir.y * NEEDLE_SPEED,
            z: launchDir.z * NEEDLE_SPEED
        },
        yaw: rot.y,
        pitch: rot.x,
        state: "flight",
        flightTicks: 0,
        stateTicks: 0
    });

    if (shotSpec.subSound) {
        playSoundNearby(dim, "aethelgard.tsukumo.flurry", spawnLoc, {
            volume: 0.78,
            pitch: shotSpec.subPitch ?? 1.18,
            maxDistance: 32
        });
    }

    if (consumed.depleted) {
        clearTsukumoCombo(player.id);
    }
    return true;
}

function isDamageableNeedleTarget(entity, ownerId) {
    if (!isEntityValid(entity) || entity.id === ownerId) return false;
    if (HELPER_AND_IGNORED_TYPES.has(entity.typeId)) return false;
    if (isProtectedPlayer(entity)) return false;
    try {
        if (entity.hasTag?.("no_pvp")) return false;
        const familyComp = entity.getComponent("minecraft:type_family");
        if (familyComp?.hasTypeFamily("inanimate") || familyComp?.hasTypeFamily("damage") || familyComp?.hasTypeFamily("npc")) {
            return false;
        }
        const health = entity.getComponent("minecraft:health");
        if (!health || health.currentValue <= 0) return false;
    } catch {
        return false;
    }
    return true;
}

function getEntityHitRadius(ent, height) {
    const known = ENTITY_HIT_RADII[ent.typeId];
    if (known !== undefined) return known;
    return Math.max(ENTITY_HIT_RADIUS, Math.min(1.0, height * 0.30));
}

function intersectRayAabb(start, dir, maxDist, minX, maxX, minY, maxY, minZ, maxZ) {
    let tMin = 0;
    let tMax = maxDist;
    const axes = [
        [start.x, dir.x, minX, maxX],
        [start.y, dir.y, minY, maxY],
        [start.z, dir.z, minZ, maxZ]
    ];
    for (const [o, d, lo, hi] of axes) {
        if (Math.abs(d) < 1e-8) {
            if (o < lo || o > hi) return -1;
        } else {
            let t1 = (lo - o) / d;
            let t2 = (hi - o) / d;
            if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
            if (t1 > tMin) tMin = t1;
            if (t2 < tMax) tMax = t2;
            if (tMin > tMax) return -1;
        }
    }
    return tMin;
}

// Exact swept 3D ray-vs-AABB intersection for high-speed entity hit detection (zero tunneling, accurate at steep angles & large mobs!)
function findFirstEntityHitAlongSegment(dim, start, dir, maxDist, ownerId) {
    const mid = {
        x: start.x + dir.x * (maxDist * 0.5),
        y: start.y + dir.y * (maxDist * 0.5),
        z: start.z + dir.z * (maxDist * 0.5)
    };
    let candidates;
    try {
        candidates = dim.getEntities({ location: mid, maxDistance: maxDist * 0.5 + 3.4 });
    } catch {
        return null;
    }

    let bestHit = null;
    let bestT = maxDist + 1;

    for (const ent of candidates) {
        if (!isDamageableNeedleTarget(ent, ownerId)) continue;
        try {
            const feet = ent.location;
            const head = ent.getHeadLocation();
            const minY = feet.y - 0.16;
            const maxY = Math.max(head.y + 0.36, feet.y + 1.15);
            const height = maxY - feet.y;
            const radius = getEntityHitRadius(ent, height);

            const tEnter = intersectRayAabb(
                start, dir, maxDist,
                feet.x - radius, feet.x + radius,
                minY, maxY,
                feet.z - radius, feet.z + radius
            );
            if (tEnter >= 0 && tEnter < bestT) {
                bestT = tEnter;
                bestHit = {
                    entity: ent,
                    point: {
                        x: start.x + dir.x * tEnter,
                        y: start.y + dir.y * tEnter,
                        z: start.z + dir.z * tEnter
                    },
                    dist: tEnter
                };
            }
        } catch {}
    }

    return bestHit;
}

function stepSingleNeedle(rec) {
    if (!isEntityValid(rec.entity)) return false;

    if (rec.state === "dissolving") {
        rec.stateTicks++;
        if (rec.stateTicks >= NEEDLE_DISSOLVE_TICKS) {
            removeEntitySafe(rec.entity);
            return false;
        }
        return true;
    }

    if (rec.state === "embedded") {
        rec.stateTicks++;
        // If supporting block was mined/destroyed while embedded, dissolve cleanly instead of floating!
        if (rec.embeddedBlockLoc && rec.stateTicks % 4 === 0) {
            try {
                const b = rec.dimension.getBlock(rec.embeddedBlockLoc);
                if (b && (b.isAir || b.isLiquid)) {
                    startNeedleDissolve(rec);
                    return true;
                }
            } catch {}
        }
        if (rec.stateTicks >= NEEDLE_EMBED_HOLD_TICKS) {
            startNeedleDissolve(rec);
        }
        return true;
    }

    // State: "flight"
    rec.flightTicks++;
    if (rec.flightTicks > NEEDLE_MAX_FLIGHT_TICKS) {
        startNeedleDissolve(rec);
        return true;
    }

    const prev = rec.loc;
    const speed = Math.hypot(rec.vel.x, rec.vel.y, rec.vel.z);
    if (speed < 0.05) {
        startNeedleDissolve(rec);
        return true;
    }
    const dir = { x: rec.vel.x / speed, y: rec.vel.y / speed, z: rec.vel.z / speed };

    // 1. Check solid block intersection along this tick's displacement
    let blockHit = null;
    let blockDist = speed;
    try {
        const ray = rec.dimension.getBlockFromRay(prev, dir, {
            maxDistance: speed,
            includePassableBlocks: false,
            includeLiquidBlocks: false
        });
        if (ray && ray.block && !ray.block.isAir && !ray.block.isLiquid && ray.block.typeId !== SUSANO_LIGHT) {
            const point = {
                x: ray.block.location.x + ray.faceLocation.x,
                y: ray.block.location.y + ray.faceLocation.y,
                z: ray.block.location.z + ray.faceLocation.z
            };
            blockDist = Math.hypot(point.x - prev.x, point.y - prev.y, point.z - prev.z);
            blockHit = { block: ray.block, point };
        }
    } catch {}

    // 2. Check living entity intersection BEFORE any solid wall (with point-blank back-sweep on tick 1!)
    const backSweep = rec.flightTicks === 1 ? 0.45 : 0;
    const sweepStart = backSweep > 0
        ? { x: prev.x - dir.x * backSweep, y: prev.y - dir.y * backSweep, z: prev.z - dir.z * backSweep }
        : prev;
    const entityHit = findFirstEntityHitAlongSegment(rec.dimension, sweepStart, dir, blockDist + backSweep, rec.ownerId);

    if (entityHit) {
        // Interpolate trail up to hit point
        spawnParticleSafe(rec.dimension, "aethelgard:tsukumo_trail_mote", {
            x: (prev.x + entityHit.point.x) * 0.5,
            y: (prev.y + entityHit.point.y) * 0.5,
            z: (prev.z + entityHit.point.z) * 0.5
        });
        let damaged = false;
        try { damaged = applyTsukumoNeedleDamage(rec.owner, entityHit.entity, dir); }
        catch { /* The target became unavailable after the collision query. */ }
        spawnParticleSafe(rec.dimension, "aethelgard:tsukumo_impact_spark", entityHit.point);
        playSoundNearby(rec.dimension, "aethelgard.tsukumo.hit", entityHit.point, {
            volume: 0.9,
            pitch: 1.05 + Math.random() * 0.16,
            maxDistance: 32
        });
        if (damaged && isEntityValid(rec.owner)) {
            try { rec.owner.playSound("random.orb", { volume: 0.25, pitch: 1.85 }); } catch {}
        }
        removeEntitySafe(rec.entity);
        return false;
    }

    if (blockHit) {
        // Needle tip extends +1.03 blocks ahead of origin and wobblePivot sits at +0.75 blocks ahead.
        // Backstep 0.72 blocks so the razor tip embeds ~0.31 blocks cleanly into the block while wobblePivot sits right at the surface and the glowing shaft + fins remain fully visible!
        const embedLoc = {
            x: blockHit.point.x - dir.x * 0.72,
            y: blockHit.point.y - dir.y * 0.72,
            z: blockHit.point.z - dir.z * 0.72
        };
        rec.loc = embedLoc;
        rec.embeddedBlockLoc = { ...blockHit.block.location };
        rec.state = "embedded";
        rec.stateTicks = 0;
        const rot = rotationFromVector(dir);
        rec.yaw = rot.y;
        rec.pitch = rot.x;
        try {
            rec.entity.teleport(embedLoc, { dimension: rec.dimension, rotation: { x: 0, y: rot.y } });
            rec.entity.setProperty("aethelgard:yaw", rot.y);
            rec.entity.setProperty("aethelgard:pitch", rot.x);
            rec.entity.setProperty("aethelgard:embedded", true);
        } catch {
            removeEntitySafe(rec.entity);
            return false;
        }
        spawnParticleSafe(rec.dimension, "aethelgard:tsukumo_impact_spark", blockHit.point);
        playSoundNearby(rec.dimension, "aethelgard.tsukumo.hit", blockHit.point, {
            volume: 0.72,
            pitch: 0.90 + Math.random() * 0.14,
            maxDistance: 26
        });
        trimEmbeddedCap();
        return true;
    }

    // 3. Advance smoothly through open air with subtle realistic gravity & accurate tangent pitch!
    const nextLoc = {
        x: prev.x + rec.vel.x,
        y: prev.y + rec.vel.y,
        z: prev.z + rec.vel.z
    };

    // Bridge high-speed movement with 2 interpolated crimson glow motes -> zero gaps in trail!
    spawnParticleSafe(rec.dimension, "aethelgard:tsukumo_trail_mote", {
        x: prev.x + rec.vel.x * 0.35,
        y: prev.y + rec.vel.y * 0.35,
        z: prev.z + rec.vel.z * 0.35
    });
    spawnParticleSafe(rec.dimension, "aethelgard:tsukumo_trail_mote", {
        x: prev.x + rec.vel.x * 0.75,
        y: prev.y + rec.vel.y * 0.75,
        z: prev.z + rec.vel.z * 0.75
    });

    rec.vel.x *= NEEDLE_DRAG;
    rec.vel.y = (rec.vel.y - NEEDLE_GRAVITY) * NEEDLE_DRAG;
    rec.vel.z *= NEEDLE_DRAG;
    rec.loc = nextLoc;

    const nextRot = rotationFromVector(rec.vel);
    rec.yaw = nextRot.y;
    rec.pitch = nextRot.x;

    try {
        rec.entity.teleport(nextLoc, { dimension: rec.dimension, rotation: { x: 0, y: nextRot.y } });
        rec.entity.setProperty("aethelgard:yaw", nextRot.y);
        rec.entity.setProperty("aethelgard:pitch", nextRot.x);
    } catch {
        removeEntitySafe(rec.entity);
        return false;
    }
    return true;
}

// ========================================================
// 5-COMBO INFINITE LOOP CONTROLLER
// ========================================================
function playTsukumoStage(player, stageIndex, isLoop = false) {
    if (!holdingTsukumo(player) || activeCasting.has(player.id)) return;
    if (countTsukumoInInventory(player) <= 0 && getTsukumoReserve(player) <= 0) return;

    const stage = TSUKUMO_COMBO_STAGES[stageIndex];
    const nowTick = system.currentTick || 0;

    combos.set(player.id, {
        player,
        index: stageIndex,
        isLoop,
        start: nowTick,
        lastInput: nowTick,
        queued: false,
        firedShots: new Set()
    });
    idleGrips.delete(player.id);

    const tpAnim = isLoop ? stage.loopAnim : stage.openAnim;
    const fpAnim = isLoop ? stage.fpLoopAnim : stage.fpOpenAnim;
    const fxState = isLoop ? stage.fxStateLoop : stage.fxStateOpen;

    // Synchronize Third-Person, First-Person, AND Synced FX Glow Rig on the EXACT same tick!
    setFxRigState(player, fxState, fxState === 1);

    try {
        player.playAnimation(tpAnim, {
            controller: POSE_CONTROLLER,
            stopExpression: UNEQUIPPED + " || q.any_animation_finished",
            blendOutTime: 0
        });
    } catch {}

    try {
        player.playAnimation(fpAnim, {
            controller: FIRST_PERSON_POSE_CONTROLLER,
            players: [player],
            stopExpression: UNEQUIPPED,
            blendOutTime: 0
        });
    } catch {}

    // Crisp cyclic throw SFX (whoosh + metallic chakra chime) with smooth pitch progression across 1->5->1
    playSoundNearby(player.dimension, stage.sound, player.location, {
        volume: 0.92,
        pitch: stage.pitch,
        maxDistance: 36
    });
    try {
        player.playSound("item.trident.throw", { volume: 0.24, pitch: 1.55 + stageIndex * 0.06 });
    } catch {}

    if (stage.shake) {
        try { player.runCommand("camerashake add @s " + stage.shake); } catch {}
    }

    // Fire any 0-tick shots immediately (if any stage uses tick 0)
    const state = combos.get(player.id);
    if (state) {
        for (let i = 0; i < stage.shots.length; i++) {
            if (stage.shots[i].tick === 0) {
                state.firedShots.add(i);
                spawnTsukumoNeedle(player, stage.shots[i]);
            }
        }
    }
}

export function triggerTsukumoAttack(player) {
    if (!isEntityValid(player) || activeCasting.has(player.id) || !holdingTsukumo(player)) return;
    const nowTick = system.currentTick || 0;
    const combo = combos.get(player.id);

    if (!combo) {
        playTsukumoStage(player, 0, false);
        return;
    }

    // Prevent double-trigger on the same physical press (e.g., swing + block interact same tick)
    if (nowTick - combo.lastInput <= 1) return;
    combo.lastInput = nowTick;

    const stage = TSUKUMO_COMBO_STAGES[combo.index];
    const elapsed = nowTick - combo.start;

    // Past the 1.3-1.4s responsive combo window -> restart cleanly from Combo 1 Open
    if (elapsed > stage.close) {
        playTsukumoStage(player, 0, false);
        return;
    }

    // Inside chain window -> IMMEDIATELY flow seamlessly to next combo (5 wraps cleanly to 1_loop!)
    if (elapsed >= stage.open) {
        const nextIndex = (combo.index + 1) % TSUKUMO_COMBO_STAGES.length;
        playTsukumoStage(player, nextIndex, nextIndex === 0);
        return;
    }

    // Early press during swing -> buffer input so it chains on the EXACT open tick!
    if (elapsed >= stage.bufferFrom) {
        combo.queued = true;
    }
}

export function updateTsukumo() {
    const nowTick = system.currentTick || 0;

    // 1. Update active player combos & staggered multi-needle releases
    for (const [id, combo] of combos) {
        const { player, index, start } = combo;
        const stage = TSUKUMO_COMBO_STAGES[index];
        const elapsed = nowTick - start;

        if (activeCasting.has(id) || !isEntityValid(player) || !holdingTsukumo(player) ||
            (player.getComponent("minecraft:health")?.currentValue ?? 0) <= 0) {
            clearTsukumoCombo(id, true);
            continue;
        }

        // Fire staggered projectiles on their exact choreographed ticks
        for (let i = 0; i < stage.shots.length; i++) {
            if (!combo.firedShots.has(i) && elapsed >= stage.shots[i].tick) {
                combo.firedShots.add(i);
                spawnTsukumoNeedle(player, stage.shots[i]);
                if (!combos.has(id)) break; // Stopped if ammo depleted
            }
        }
        if (!combos.has(id)) continue;

        // Execute buffered combo chain seamlessly at exact `stage.open` tick!
        if (combo.queued && elapsed >= stage.open) {
            const nextIndex = (index + 1) % TSUKUMO_COMBO_STAGES.length;
            playTsukumoStage(player, nextIndex, nextIndex === 0);
            continue;
        }

        // Smooth idle return once recovery clip completes
        if (elapsed >= stage.poseTicks) {
            clearTsukumoCombo(id, true);
        }
    }

    // 2. Step all airborne, embedded, and dissolving 3D needles
    for (let i = activeNeedles.length - 1; i >= 0; i--) {
        if (!stepSingleNeedle(activeNeedles[i])) {
            activeNeedles.splice(i, 1);
        }
    }

    // 3. Periodically sweep recently interacted container blocks/entities (every 10 ticks)
    if (nowTick % 10 === 0) {
        for (const [key, entry] of watchedContainerBlocks) {
            if (nowTick > entry.expiresAt) {
                watchedContainerBlocks.delete(key);
                continue;
            }
            try {
                const block = entry.dim.getBlock(entry.loc);
                if (block) purgeTsukumoFromBlockContainer(block);
            } catch {}
        }
        for (const [eid, entry] of watchedContainerEntities) {
            if (nowTick > entry.expiresAt || !isEntityValid(entry.entity)) {
                watchedContainerEntities.delete(eid);
                continue;
            }
            purgeTsukumoFromNonPlayerEntity(entry.entity);
        }
    }

    // 4. Periodically prune stale hurt timestamps (every 100 ticks)
    if (nowTick % 100 === 0) {
        for (const [eid, t] of recentHurtTick) {
            if (nowTick - t > 40) recentHurtTick.delete(eid);
        }
        for (const [eid, t] of lastTsukumoHitTick) {
            if (nowTick - t > 40) lastTsukumoHitTick.delete(eid);
        }
        for (const [eid, rec] of lastObservedNeedleDamage) {
            if (nowTick - rec.tick > 40) lastObservedNeedleDamage.delete(eid);
        }
    }
}

export function cleanTsukumoOrphans() {
    for (const dimId of ["overworld", "nether", "the_end"]) {
        try {
            const dim = world.getDimension(dimId);
            for (const typeId of [TSUKUMO_NEEDLE_ID, TSUKUMO_FX_ID]) {
                for (const ent of dim.getEntities({ type: typeId })) {
                    removeEntitySafe(ent);
                }
            }
        } catch {}
    }
}

// ========================================================
// EVENT SUBSCRIPTIONS (INPUTS, ANTI-DROP, ANTI-CONTAINER, HURT TRACKING)
// ========================================================
function purgeTsukumoItemEntity(entity) {
    if (!isEntityValid(entity) || entity.typeId !== "minecraft:item") return;
    try {
        if (entity.getComponent("minecraft:item")?.itemStack?.typeId === SUSANO_TSUKUMO) {
            removeEntitySafe(entity);
        }
    } catch {}
}

function purgeTsukumoFromBlockContainer(block) {
    if (!block) return;
    try {
        const container = block.getComponent("minecraft:inventory")?.container;
        if (!container) return;
        for (let slot = 0; slot < container.size; slot++) {
            if (container.getItem(slot)?.typeId === SUSANO_TSUKUMO) {
                container.setItem(slot, undefined);
            }
        }
    } catch {}
}

function purgeTsukumoFromNonPlayerEntity(entity) {
    if (!isEntityValid(entity) || entity.typeId === "minecraft:player") return;
    try {
        const equippable = entity.getComponent("minecraft:equippable");
        if (equippable) {
            for (const slot of NON_PLAYER_EQUIP_SLOTS) {
                if (equippable.getEquipment(slot)?.typeId === SUSANO_TSUKUMO) {
                    equippable.setEquipment(slot, undefined);
                }
            }
        }
    } catch {}
    try {
        const container = entity.getComponent("minecraft:inventory")?.container;
        if (container) {
            for (let slot = 0; slot < container.size; slot++) {
                if (container.getItem(slot)?.typeId === SUSANO_TSUKUMO) {
                    container.setItem(slot, undefined);
                }
            }
        }
    } catch {}
}

function watchContainerBlock(block) {
    if (!block) return;
    try {
        const hasInv = CONTAINER_INTERACT_BLOCKS.has(block.typeId) || !!block.getComponent("minecraft:inventory")?.container;
        if (!hasInv) return;
        const loc = block.location;
        const dim = block.dimension;
        if (!loc || !dim) return;
        const key = `${dim.id}:${loc.x},${loc.y},${loc.z}`;
        watchedContainerBlocks.set(key, { dim, loc: { ...loc }, expiresAt: (system.currentTick || 0) + 200 });
    } catch {}
}

function watchContainerEntity(entity) {
    if (!isEntityValid(entity) || entity.typeId === "minecraft:player") return;
    try {
        const hasInv = !!entity.getComponent("minecraft:inventory")?.container || !!entity.getComponent("minecraft:equippable");
        if (!hasInv) return;
        watchedContainerEntities.set(entity.id, { entity, expiresAt: (system.currentTick || 0) + 200 });
    } catch {}
}

// Use the health delta for each call and any matching hurt event delivered during it.
world.afterEvents.entityHurt.subscribe(({ hurtEntity, damage, damageSource }) => {
    if (!hurtEntity?.id || !Number.isFinite(damage) || damage <= 0) return;
    recentHurtTick.set(hurtEntity.id, system.currentTick);
    if (matchesNeedleDamage(activeNeedleDamage, hurtEntity, damageSource)) {
        activeNeedleDamage.damage = damage;
    }
});

// Prevent block breaking, vanilla punch damage, and accidental container/entity interaction while holding Tsukumo
world.beforeEvents.playerBreakBlock.subscribe((event) => {
    if (event.itemStack?.typeId === SUSANO_TSUKUMO || holdingTsukumo(event.player)) {
        event.cancel = true;
    }
});

world.beforeEvents.entityHurt.subscribe((event) => {
    const { cause, damagingEntity: attacker } = event.damageSource;
    if (cause === EntityDamageCause.entityAttack && attacker?.typeId === "minecraft:player" && holdingTsukumo(attacker)) {
        event.cancel = true;
    }
    if (matchesNeedleDamage(activeNeedleDamage, event.hurtEntity, event.damageSource)) {
        activeNeedleDamage.beforeEvent = event;
        activeNeedleDamage.cancelled = wasDamageCancelled(event);
    }
});

world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
    if (event.cancel) return;
    const { player, itemStack, block, isFirstEvent } = event;
    if (itemStack?.typeId !== SUSANO_TSUKUMO) return;
    const isContainerBlock = !!block && (CONTAINER_INTERACT_BLOCKS.has(block.typeId) || !!block.getComponent?.("minecraft:inventory")?.container);
    if (!player?.isSneaking || isContainerBlock) {
        event.cancel = true;
        if (isFirstEvent !== false && !player?.isSneaking) {
            system.run(() => {
                if (isEntityValid(player) && !player.isSneaking && holdingTsukumo(player)) {
                    triggerTsukumoAttack(player);
                }
            });
        }
    }
});

world.beforeEvents.playerInteractWithEntity.subscribe((event) => {
    if (event.cancel) return;
    const { player, itemStack } = event;
    if (itemStack?.typeId !== SUSANO_TSUKUMO) return;
    event.cancel = true;
    if (!player?.isSneaking) {
        system.run(() => {
            if (isEntityValid(player) && !player.isSneaking && holdingTsukumo(player)) {
                triggerTsukumoAttack(player);
            }
        });
    }
});

// Attack & Throw Triggers (Supports BOTH Left-Click Attack AND Right-Click Use when not sneaking!)
world.afterEvents.playerSwingStart.subscribe(({ player, heldItemStack, swingSource }) => {
    if (heldItemStack?.typeId === SUSANO_TSUKUMO && ["Attack", "None", "Mine"].includes(swingSource)) {
        triggerTsukumoAttack(player);
    }
});

world.afterEvents.playerStartBreakingBlock.subscribe(({ player }) => {
    if (holdingTsukumo(player)) triggerTsukumoAttack(player);
});

world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
    if (itemStack?.typeId === SUSANO_TSUKUMO && !source.isSneaking) {
        triggerTsukumoAttack(source);
    }
});

world.afterEvents.playerInteractWithBlock.subscribe(({ player, block, isFirstEvent }) => {
    if (isFirstEvent && !player.isSneaking && holdingTsukumo(player)) {
        triggerTsukumoAttack(player);
    }
    if (block) {
        purgeTsukumoFromBlockContainer(block);
        system.run(() => purgeTsukumoFromBlockContainer(block));
        if (isEntityValid(player) && hasTsukumoOrReserve(player)) {
            watchContainerBlock(block);
        }
    }
});

world.afterEvents.playerInteractWithEntity.subscribe(({ player, target }) => {
    if (target && target.typeId !== "minecraft:player") {
        purgeTsukumoFromNonPlayerEntity(target);
        system.run(() => purgeTsukumoFromNonPlayerEntity(target));
        if (isEntityValid(player) && hasTsukumoOrReserve(player)) {
            watchContainerEntity(target);
        }
    }
    if (isEntityValid(player) && !player.isSneaking && holdingTsukumo(player)) {
        triggerTsukumoAttack(player);
    }
});

// Anti-Drop ground item sweep
world.afterEvents.entitySpawn.subscribe((event) => {
    if (event.entity?.typeId !== "minecraft:item") return;
    purgeTsukumoItemEntity(event.entity);
    system.runTimeout(() => purgeTsukumoItemEntity(event.entity), 1);
});

// Hotbar switch, dimension change, death, respawn, and leave cleanup
world.afterEvents.playerHotbarSelectedSlotChange.subscribe(({ player, previousSlotSelected }) => {
    clearTsukumoCombo(player.id);
    enforceTsukumoLock(player, previousSlotSelected);
});

world.afterEvents.playerDimensionChange.subscribe(({ player }) => {
    clearTsukumoCombo(player.id);
    removeFxRig(player.id);
});

world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    recentHurtTick.delete(deadEntity.id);
    lastTsukumoHitTick.delete(deadEntity.id);
    lastObservedNeedleDamage.delete(deadEntity.id);
    if (deadEntity?.typeId !== "minecraft:player") return;
    clearTsukumoCombo(deadEntity.id);
    removeFxRig(deadEntity.id);
    let deathDim;
    let deathLoc;
    try {
        deathDim = deadEntity.dimension;
        deathLoc = { ...deadEntity.location };
    } catch {}
    if (deathDim && deathLoc) {
        system.run(() => {
            try {
                for (const itemEntity of deathDim.getEntities({ type: "minecraft:item", location: deathLoc, maxDistance: 6 })) {
                    purgeTsukumoItemEntity(itemEntity);
                }
            } catch {}
        });
    }
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    missingWhileMovingTicks.delete(playerId);
    clearTsukumoCombo(playerId);
    removeFxRig(playerId);
});

world.afterEvents.playerSpawn.subscribe(({ player }) => {
    if (!isEntityValid(player)) return;
    enforceTsukumoInventory(player);
});
