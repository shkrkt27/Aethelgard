import { distance } from "./spatial.js";
import { isEntityValid as valid } from "./entity_utils.js";
import { SPELL_COST } from "./mana.js";
import { notifyInsufficientMana, notifySkill, SKILL_NAMES } from "./skill_notifications.js";
import { playSoundAt, playSoundFor } from "./spell_audio.js";

const TELEPORT_CONFIG = Object.freeze({
    range: 100,
    manaCost: SPELL_COST.astralTeleport,
    standingHeight: 1.82,
    halfWidth: 0.31,
    minTravel: 1,
    waitTicks: 100,
    retryTicks: 2,
    maxEngineAttempts: 8,
    soundId: "mob.endermen.portal",
    arrivalSoundDelayTicks: 1
});

const AREA_PROPERTY = "aethelgard:teleport_areas";
const SKY_DESCENT_PROPERTY = "aethelgard:astral_sky_descent";
const SLOW_FALLING = "slow_falling";
const MAX_EFFECT_TICKS = 20000000;
const AIR = new Set(["minecraft:air", "minecraft:cave_air", "minecraft:void_air"]);
const SUSANO_LIGHT = "minecraft:light_block_15";
const WATER = new Set(["minecraft:water", "minecraft:flowing_water"]);
const DANGEROUS_FLOOR = new Set([
    "minecraft:lava",
    "minecraft:flowing_lava",
    "minecraft:water",
    "minecraft:flowing_water",
    "minecraft:fire",
    "minecraft:soul_fire",
    "minecraft:magma",
    "minecraft:cactus",
    "minecraft:campfire",
    "minecraft:soul_campfire",
    "minecraft:powder_snow",
    "minecraft:wither_rose"
]);
const BLOCKED = { kind: "blocked", id: "out_of_world" };
const UNKNOWN = { kind: "unknown" };
const AXES = ["x", "y", "z"];
const OFFSETS = [];
for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) OFFSETS.push({ x, z });
OFFSETS.sort((a, b) => a.x * a.x + a.z * a.z - b.x * b.x - b.z * b.z);

function finite(point) {
    return !!point && AXES.every(axis => Number.isFinite(point[axis]));
}
function along(origin, direction, amount) {
    return {
        x: origin.x + direction.x * amount,
        y: origin.y + direction.y * amount,
        z: origin.z + direction.z * amount
    };
}

// Every attempt uses fresh block data. Missing chunks and read errors are never air.
function blockReader(job) {
    const cache = new Map();
    return location => {
        const point = { x: Math.floor(location.x), y: Math.floor(location.y), z: Math.floor(location.z) };
        if (job.limits && (point.y < job.limits.min || point.y >= job.limits.max)) return BLOCKED;
        const key = `${point.x},${point.y},${point.z}`;
        if (cache.has(key)) return cache.get(key);
        let result = UNKNOWN;
        try {
            const block = job.dimension.getBlock(point);
            if (block) {
                // The sword places a non-colliding light in its holder's head voxel.
                const passable = (block.isAir && AIR.has(block.typeId)) || block.typeId === SUSANO_LIGHT;
                result = { kind: passable ? "air" : "blocked", id: block.typeId };
            }
        } catch {}
        if (result.kind === "unknown") job.unknown = true;
        cache.set(key, result);
        return result;
    };
}

// Traverse complete voxels rather than assuming a failed long ray means clear sky.
function trace(job, read) {
    const cell = {},
        step = {},
        next = {},
        delta = {};
    for (const axis of AXES) {
        cell[axis] = Math.floor(job.head[axis]);
        step[axis] = Math.sign(job.direction[axis]);
        delta[axis] = step[axis] ? Math.abs(1 / job.direction[axis]) : Infinity;
        next[axis] =
            step[axis] > 0
                ? (cell[axis] + 1 - job.head[axis]) * delta[axis]
                : step[axis] < 0
                  ? (job.head[axis] - cell[axis]) * delta[axis]
                  : Infinity;
    }
    let travelled = 0,
        normal = { x: 0, y: 0, z: 0 };
    for (let count = 0; count < 400; count++) {
        const block = read(cell);
        if (block.kind === "unknown") return { unknown: true };
        // Water does not obstruct aiming, including the submerged starting voxel.
        // Arrival checks still require air; waterlogged solids and lava still block.
        if (block.kind !== "air" && !WATER.has(block.id)) return { cell: { ...cell }, normal, distance: travelled };
        const axis = next.x <= next.y && next.x <= next.z ? "x" : next.y <= next.z ? "y" : "z";
        travelled = next[axis];
        if (travelled > TELEPORT_CONFIG.range) return { distance: TELEPORT_CONFIG.range };
        cell[axis] += step[axis];
        next[axis] += delta[axis];
        normal = { x: 0, y: 0, z: 0 };
        normal[axis] = -step[axis];
    }
    return { unknown: true };
}

function clearBody(job, point, read) {
    if (!finite(point)) return false;
    const travelled = distance(job.origin, point);
    if (travelled < TELEPORT_CONFIG.minTravel || travelled > TELEPORT_CONFIG.range + 0.000001) return false;
    const minX = Math.floor(point.x - job.width),
        maxX = Math.floor(point.x + job.width - 0.000001);
    const minZ = Math.floor(point.z - job.width),
        maxZ = Math.floor(point.z + job.width - 0.000001);
    const minY = Math.floor(point.y + 0.000001),
        maxY = Math.floor(point.y + job.height - 0.000001);
    for (let x = minX; x <= maxX; x++)
        for (let z = minZ; z <= maxZ; z++) {
            for (let y = minY; y <= maxY; y++) if (read({ x, y, z }).kind !== "air") return false;
            const floor = read({ x, y: Math.floor(point.y) - 1, z });
            if (floor.kind === "unknown" || floor.id === "out_of_world" || DANGEROUS_FLOOR.has(floor.id)) return false;
        }
    return true;
}

function* destinations(job, ray) {
    let base = along(job.origin, job.direction, ray.distance);
    if (ray.cell) {
        base.x = ray.cell.x + 0.5 + ray.normal.x;
        base.z = ray.cell.z + 0.5 + ray.normal.z;
        if (ray.normal.y > 0) base.y = ray.cell.y + 1;
        else if (ray.normal.y < 0) base.y = ray.cell.y - job.height - 0.05;
    }
    yield base;
    for (const offset of OFFSETS) {
        for (const dy of [0, 1, -1, 2, -2]) {
            yield {
                x: Math.floor(base.x) + 0.5 + offset.x,
                y: Math.floor(base.y) + dy,
                z: Math.floor(base.z) + 0.5 + offset.z
            };
        }
    }
    // A blocked head-height destination may still have a safe landing before it.
    for (let d = Math.max(0, ray.distance - 0.5); d >= TELEPORT_CONFIG.minTravel; d -= 1) {
        yield along(job.origin, job.direction, d);
    }
}

export function createSafeTeleport({ world, manaPool, activeCasting, spawnParticleSafe }) {
    const pending = new Map();
    const arrivalSounds = [];
    let sequence = 0,
        tick = 0,
        initialized = false;

    function savedAreas() {
        try {
            const stored = world.getDynamicProperty(AREA_PROPERTY);
            const records = typeof stored === "string" ? JSON.parse(stored) : [];
            return Array.isArray(records)
                ? records.filter(
                      record =>
                          typeof record?.name === "string" &&
                          /^aethelgard_tp_[a-z0-9_]+$/.test(record.name) &&
                          typeof record.dimension === "string"
                  )
                : [];
        } catch (e) {
            return [];
        }
    }
    function saveAreas(records) {
        world.setDynamicProperty(AREA_PROPERTY, records.length ? JSON.stringify(records) : undefined);
    }
    function cleanOrphans() {
        initialized = true;
        const live = new Set([...pending.values()].map(job => job.area));
        const retained = [];
        for (const record of savedAreas()) {
            if (live.has(record.name)) {
                retained.push(record);
                continue;
            }
            try {
                world.getDimension(record.dimension).runCommand(`tickingarea remove ${record.name}`);
            } catch (e) {
                retained.push(record);
            }
        }
        try {
            saveAreas(retained);
        } catch {}
    }
    function removeArea(job) {
        if (!job.area) return;
        try {
            job.dimension.runCommand(`tickingarea remove ${job.area}`);
            saveAreas(savedAreas().filter(record => record.name !== job.area));
        } catch {} // A persisted record permits another cleanup after a reload.
        job.area = null;
    }
    function finish(job, message) {
        if (pending.get(job.player.id) !== job) return;
        pending.delete(job.player.id);
        activeCasting.delete(job.player.id);
        removeArea(job);
        if (message) notifySkill(job.player, SKILL_NAMES.astralTeleport, message);
    }
    function cancel(playerId) {
        for (let i = arrivalSounds.length - 1; i >= 0; i--) {
            if (arrivalSounds[i].playerId === playerId) arrivalSounds.splice(i, 1);
        }
        const job = pending.get(playerId);
        if (job) finish(job);
    }
    function loadArea(job) {
        if (job.area || job.loadAttempted) return;
        job.loadAttempted = true;
        const name = `aethelgard_tp_${Date.now().toString(36)}_${(++sequence).toString(36)}`;
        const end = along(job.origin, job.direction, TELEPORT_CONFIG.range);
        const y = job.limits
            ? Math.max(job.limits.min, Math.min(job.limits.max - 1, Math.floor(job.origin.y)))
            : Math.floor(job.origin.y);
        const minX = Math.floor(Math.min(job.origin.x, end.x)) - 4,
            minZ = Math.floor(Math.min(job.origin.z, end.z)) - 4;
        const maxX = Math.floor(Math.max(job.origin.x, end.x)) + 4,
            maxZ = Math.floor(Math.max(job.origin.z, end.z)) + 4;
        try {
            // Persist ownership before creating a world-persistent ticking area.
            saveAreas([...savedAreas(), { name, dimension: job.dimension.id }]);
            job.area = name;
            const result = job.dimension.runCommand(
                `tickingarea add ${minX} ${y} ${minZ} ${maxX} ${y} ${maxZ} ${name} true`
            );
            if (result.successCount === 0) throw new Error("Destination area could not be loaded");
        } catch (e) {
            // A rejected add command created no area; do not leave a stale
            // recovery record when commands are disabled or the quota is full.
            const rejected = job.area;
            job.area = null;
            if (rejected)
                try {
                    saveAreas(savedAreas().filter(record => record.name !== rejected));
                } catch {}
        }
        notifySkill(job.player, SKILL_NAMES.astralTeleport, "Preparing your destination...");
    }
    function teleportSound(dimension, location) {
        playSoundAt(dimension, TELEPORT_CONFIG.soundId, location, { maxDistance: 32 });
    }
    function effects(dimension, location) {
        for (let i = 0; i < 40; i++)
            spawnParticleSafe(dimension, "minecraft:endrod", {
                x: location.x + (Math.random() - 0.5) * 2,
                y: location.y + Math.random() * 2,
                z: location.z + (Math.random() - 0.5) * 2
            });
    }
    // On spawn/reload schedule one check of persistent ownership. Only live
    // descents stay registered. A failed read is retried rather than discarded.
    const descending = new Set();
    function trackDescent(id) {
        descending.add(id);
    }
    function forgetDescent(id) {
        descending.delete(id);
    }
    function ensureSkyDescentEffect(player) {
        if (player.getEffect(SLOW_FALLING)) return;
        if (player.getDynamicProperty(SKY_DESCENT_PROPERTY) !== true)
            player.setDynamicProperty(SKY_DESCENT_PROPERTY, true);
        try {
            if (player.runCommand(`effect @s ${SLOW_FALLING} infinite 0 true`).successCount > 0) return;
        } catch {
            /* The script effect still works if the command is unavailable. */
        }
        player.addEffect(SLOW_FALLING, MAX_EFFECT_TICKS, { showParticles: false });
    }
    function startSkyDescent(player) {
        trackDescent(player.id);
        if (player.getDynamicProperty(SKY_DESCENT_PROPERTY) === undefined) {
            // Remember the descent even if a potion already provides the effect.
            player.setDynamicProperty(SKY_DESCENT_PROPERTY, false);
        }
        ensureSkyDescentEffect(player);
    }
    function clearSkyDescent(player) {
        try {
            const ownsEffect = player.getDynamicProperty(SKY_DESCENT_PROPERTY);
            if (ownsEffect === undefined) return forgetDescent(player.id);
            if (ownsEffect && player.getEffect(SLOW_FALLING)?.amplifier === 0) {
                player.removeEffect(SLOW_FALLING);
            }
            player.setDynamicProperty(SKY_DESCENT_PROPERTY, undefined);
            forgetDescent(player.id);
        } catch {
            /* Retry if the player is between loaded states. */
        }
    }
    function updateSkyDescent(player) {
        try {
            if (player.getDynamicProperty(SKY_DESCENT_PROPERTY) === undefined) return forgetDescent(player.id);
            // Check the surface at the new position. The ground flag can still
            // reflect the departure during the tick in which teleportation ran.
            const grounded = player.getBlockStandingOn ? !!player.getBlockStandingOn() : player.isOnGround;
            if (grounded || player.isInWater || !(player.getComponent("minecraft:health")?.currentValue > 0)) {
                clearSkyDescent(player);
            } else {
                ensureSkyDescentEffect(player);
            }
        } catch {
            /* Retry when the player or landing chunk becomes available. */
        }
    }
    function attempt(job) {
        job.unknown = false;
        const read = blockReader(job),
            ray = trace(job, read);
        if (ray.unknown) {
            loadArea(job);
            return;
        }
        let engineAttempts = 0;
        const seen = new Set();
        for (const point of destinations(job, ray)) {
            const key = `${point.x.toFixed(4)},${point.y.toFixed(4)},${point.z.toFixed(4)}`;
            if (seen.has(key)) continue;
            seen.add(key);
            if (!clearBody(job, point, read)) continue;
            if (TELEPORT_CONFIG.manaCost > 0 && !manaPool.spend(job.player, TELEPORT_CONFIG.manaCost)) {
                finish(job);
                notifyInsufficientMana(job.player, SKILL_NAMES.astralTeleport, TELEPORT_CONFIG.manaCost);
                return;
            }
            let moved = false;
            const departure = { ...job.player.location };
            try {
                // This is the only movement operation: the engine must also accept
                // the entity's real collision shape. Never fall back to teleport().
                moved =
                    job.player.tryTeleport(point, {
                        dimension: job.dimension,
                        checkForBlocks: true,
                        keepVelocity: false
                    }) === true;
            } catch {}
            if (moved) {
                // Capture the engine's actual arrival, including any adjustment;
                // never derive audio positions from the maximum 100-block range.
                let arrival;
                try {
                    arrival = { ...job.player.location };
                } catch {}
                teleportSound(job.dimension, departure);
                try {
                    effects(job.dimension, departure);
                } catch {}
                if (finite(arrival)) {
                    const belowArrival = { x: arrival.x, y: Math.floor(arrival.y) - 1, z: arrival.z };
                    if (job.direction.y > 0 && arrival.y > departure.y && read(belowArrival).kind === "air") {
                        try {
                            startSkyDescent(job.player);
                        } catch {
                            /* Teleport has already succeeded. */
                        }
                    }
                    arrivalSounds.push({
                        playerId: job.player.id,
                        dimension: job.dimension,
                        location: arrival,
                        due: tick + TELEPORT_CONFIG.arrivalSoundDelayTicks
                    });
                    try {
                        effects(job.dimension, arrival);
                    } catch {}
                }
                // The departure audio is sent while any temporary area is still
                // loaded. Arrival audio waits for the next player update tick.
                finish(job);
                return;
            }
            if (TELEPORT_CONFIG.manaCost > 0) manaPool.regenerate(job.player, TELEPORT_CONFIG.manaCost);
            if (++engineAttempts >= TELEPORT_CONFIG.maxEngineAttempts) break;
        }
        if (job.unknown || engineAttempts) {
            loadArea(job);
            return;
        }
        finish(job, "Teleport cancelled. No safe destination was found.");
    }

    function start(player) {
        if (!valid(player) || activeCasting.has(player.id) || pending.has(player.id)) return false;
        if (!initialized) cleanOrphans();
        try {
            if (!(player.getComponent("minecraft:health")?.currentValue > 0)) return false;
            if (TELEPORT_CONFIG.manaCost > 0 && manaPool.get(player) < TELEPORT_CONFIG.manaCost) {
                notifyInsufficientMana(player, SKILL_NAMES.astralTeleport, TELEPORT_CONFIG.manaCost);
                playSoundFor(player, "note.bass", { pitch: 0.5 });
                return false;
            }
            const origin = { ...player.location },
                head = player.getHeadLocation(),
                view = player.getViewDirection();
            if (!finite(origin) || !finite(head) || !finite(view)) return false;
            const length = Math.hypot(view.x, view.y, view.z);
            if (!(length > 0) || !Number.isFinite(length)) return false;
            const direction = { x: view.x / length, y: view.y / length, z: view.z / length };
            let width = Number(TELEPORT_CONFIG.halfWidth),
                height = Number(TELEPORT_CONFIG.standingHeight),
                limits;
            try {
                const bounds = player.getAABB();
                if (finite(bounds.extent)) {
                    width = Math.max(width, bounds.extent.x + 0.01, bounds.extent.z + 0.01);
                    height = Math.max(height, bounds.extent.y * 2 + 0.02);
                }
            } catch {}
            try {
                const range = player.dimension.heightRange;
                if (Number.isFinite(range.min) && Number.isFinite(range.max) && range.min < range.max)
                    limits = { min: range.min, max: range.max };
            } catch {}
            const job = {
                player,
                origin,
                head: { ...head },
                direction,
                dimension: player.dimension,
                width,
                height,
                limits,
                age: 0,
                area: null
            };
            pending.set(player.id, job);
            activeCasting.add(player.id);
            attempt(job);
            return true;
        } catch (e) {
            cancel(player.id);
            notifySkill(
                player,
                SKILL_NAMES.astralTeleport,
                "Teleport cancelled. The destination could not be checked."
            );
            return false;
        }
    }
    function update(online) {
        tick++;
        if (descending.size) {
            for (const id of descending) {
                const player = online.get(id);
                if (player) updateSkyDescent(player);
            }
        }
        if (!arrivalSounds.length && !pending.size) return;

        for (let i = 0; i < arrivalSounds.length; ) {
            const sound = arrivalSounds[i];
            if (tick < sound.due) {
                i++;
                continue;
            }
            arrivalSounds.splice(i, 1);
            const player = online.get(sound.playerId);
            try {
                if (
                    valid(player) &&
                    player.dimension.id === sound.dimension.id &&
                    player.getComponent("minecraft:health")?.currentValue > 0
                ) {
                    teleportSound(sound.dimension, sound.location);
                }
            } catch {}
        }
        for (const [id, job] of pending) {
            const player = online.get(id);
            try {
                if (
                    !valid(player) ||
                    player.dimension.id !== job.dimension.id ||
                    !(player.getComponent("minecraft:health")?.currentValue > 0)
                ) {
                    finish(job);
                    continue;
                }
                if (distance(player.location, job.origin) > 1.5) {
                    finish(job, "Teleport cancelled because you moved.");
                    continue;
                }
                if (++job.age >= TELEPORT_CONFIG.waitTicks) {
                    finish(job, "Teleport cancelled. The destination could not be confirmed safe.");
                    continue;
                }
                if (job.age % TELEPORT_CONFIG.retryTicks === 0) attempt(job);
            } catch (e) {
                finish(job, "Teleport cancelled safely.");
            }
        }
    }
    return { start, update, cancel, cleanOrphans, clearSkyDescent, trackDescent, forgetDescent };
}
