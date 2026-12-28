import { forwardFromRotation } from "../core/spatial.js";
import { isEntityValid as valid } from "../core/entity_utils.js";
import { BOUNDARY_MANA_PER_SECOND } from "../core/mana.js";
import { notifyInsufficientMana, notifySkill, SKILL_NAMES } from "../core/skill_notifications.js";
import { playSoundAt, playSoundFor } from "../core/spell_audio.js";

const TWO_PI = Math.PI * 2;
const UNLIMITED_EFFECT_TICKS = 20000000;
const ENTITY_STASIS_SLOWNESS_TICKS = 6;
const MAX_RESTORE_SPEED = 4.5;
const FALLBACK_LAUNCH_SPEED = 1.6;
const FEEDBACK_COOLDOWN_TICKS = 5;

const BOUNDARY_CONFIG = Object.freeze({
    manaPerSecond: BOUNDARY_MANA_PER_SECOND,
    drainIntervalTicks: 20 / BOUNDARY_MANA_PER_SECOND,
    radius: 3.5,
    wallRadius: 3.45,
    captureRadius: 3.5,
    releaseRadius: 3.62,
    scanRadius: 7.0,
    releaseIgnoreTicks: 14
});

const BOUNDARY_EFFECTS = Object.freeze([
    Object.freeze({ id: "regeneration", amplifier: 2 }),
    Object.freeze({ id: "absorption", amplifier: 3 }),
    Object.freeze({ id: "health_boost", amplifier: 4 }),
    Object.freeze({ id: "fire_resistance", amplifier: 0 }),
    Object.freeze({ id: "resistance", amplifier: 0 })
]);

const KNOWN_PROJECTILES = new Set([
    "minecraft:arrow",
    "minecraft:spectral_arrow",
    "minecraft:thrown_trident",
    "minecraft:trident",
    "minecraft:fireball",
    "minecraft:small_fireball",
    "minecraft:dragon_fireball",
    "minecraft:wither_skull",
    "minecraft:wither_skull_dangerous",
    "minecraft:shulker_bullet",
    "minecraft:wind_charge_projectile",
    "minecraft:breeze_wind_charge_projectile",
    "minecraft:snowball",
    "minecraft:egg",
    "minecraft:ender_pearl",
    "minecraft:splash_potion",
    "minecraft:lingering_potion",
    "minecraft:llama_spit",
    "minecraft:fireworks_rocket"
]);

const ZERO_GRAVITY_PROJECTILES = new Set([
    "minecraft:fireball",
    "minecraft:small_fireball",
    "minecraft:dragon_fireball",
    "minecraft:wither_skull",
    "minecraft:wither_skull_dangerous",
    "minecraft:shulker_bullet",
    "minecraft:wind_charge_projectile",
    "minecraft:breeze_wind_charge_projectile"
]);

const DYNAMIC_HAZARDS = new Set([
    "minecraft:tnt",
    "minecraft:falling_block",
    "minecraft:minecart",
    "minecraft:boat",
    "minecraft:chest_boat"
]);

function isProjectile(entity) {
    if (!valid(entity)) return false;
    if (KNOWN_PROJECTILES.has(entity.typeId)) return true;
    try {
        return entity.getComponent("minecraft:type_family")?.hasTypeFamily("projectile") === true;
    } catch {
        return false;
    }
}

function isLiving(entity) {
    try {
        const health = entity.getComponent("minecraft:health");
        return !!health && Number.isFinite(health.currentValue);
    } catch {
        return false;
    }
}

function safeVelocity(entity) {
    try {
        const v = entity.getVelocity?.();
        if (v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
            return { x: v.x, y: v.y, z: v.z };
        }
    } catch {
        /* Velocity unavailable on static or unloading entities. */
    }
    return { x: 0, y: 0, z: 0 };
}

function safeRotation(entity) {
    try {
        const r = entity.getRotation?.();
        if (r && Number.isFinite(r.x) && Number.isFinite(r.y)) {
            return { x: r.x, y: r.y };
        }
    } catch {
        /* Rotation is optional. */
    }
    return { x: 0, y: 0 };
}

function clampSpeed(v) {
    const len = Math.hypot(v.x, v.y, v.z);
    if (len <= MAX_RESTORE_SPEED || len === 0) return { ...v };
    const s = MAX_RESTORE_SPEED / len;
    return { x: v.x * s, y: v.y * s, z: v.z * s };
}

function dist3(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function rayMissesSphere(anchorLoc, vel, origin, safeRadius) {
    const speed = Math.hypot(vel.x, vel.y, vel.z);
    if (speed < 1e-4) return false;
    const ux = vel.x / speed,
        uy = vel.y / speed,
        uz = vel.z / speed;
    const tox = origin.x - anchorLoc.x,
        toy = origin.y - anchorLoc.y,
        toz = origin.z - anchorLoc.z;
    const proj = tox * ux + toy * uy + toz * uz;
    if (proj <= 0) return true;
    const cx = anchorLoc.x + ux * proj,
        cy = anchorLoc.y + uy * proj,
        cz = anchorLoc.z + uz * proj;
    return dist3({ x: cx, y: cy, z: cz }, origin) > safeRadius;
}

function pointSegmentClosest(p, a, b) {
    const abx = b.x - a.x,
        aby = b.y - a.y,
        abz = b.z - a.z;
    const abLenSq = abx * abx + aby * aby + abz * abz;
    if (abLenSq < 1e-8) return { x: a.x, y: a.y, z: a.z };
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / abLenSq));
    return { x: a.x + abx * t, y: a.y + aby * t, z: a.z + abz * t };
}

function casterCenter(playerLoc) {
    return { x: playerLoc.x, y: playerLoc.y + 1.0, z: playerLoc.z };
}

function entityBodyCenter(ent, origin) {
    const loc = ent.location;
    let maxY = loc.y + 1.4;
    try {
        const head = ent.getHeadLocation?.();
        if (head && Number.isFinite(head.y)) maxY = Math.max(loc.y + 0.5, head.y);
    } catch {
        /* Fallback to default entity height. */
    }
    // Vertical body clamp ensures tall or grounded mobs compare fairly against chest origin.
    const clampedY = Math.max(loc.y, Math.min(maxY, origin.y));
    return { x: loc.x, y: clampedY, z: loc.z };
}

function isPassable(dimension, loc, checkHead = false) {
    try {
        const low = dimension.getBlock({
            x: Math.floor(loc.x),
            y: Math.floor(loc.y),
            z: Math.floor(loc.z)
        });
        if (low && low.isSolid) return false;
        if (checkHead) {
            const high = dimension.getBlock({
                x: Math.floor(loc.x),
                y: Math.floor(loc.y + 1.0),
                z: Math.floor(loc.z)
            });
            if (high && high.isSolid) return false;
        }
        return true;
    } catch {
        return true;
    }
}

function safeShellPoint(dimension, origin, rawDir, targetRadius, currentLoc, checkHead = false) {
    const len = Math.hypot(rawDir.x, rawDir.y, rawDir.z);
    if (len < 1e-4) return { ...currentLoc };
    const ux = rawDir.x / len,
        uy = rawDir.y / len,
        uz = rawDir.z / len;
    const minY = dimension.heightRange?.min ?? -64;
    const maxY = (dimension.heightRange?.max ?? 320) - 1;
    // Try ideal wall radius first, stepping slightly closer only if a wall blocks displacement.
    for (const r of [targetRadius, Math.max(2.0, targetRadius - 0.55), Math.max(1.5, targetRadius - 1.1)]) {
        const candidate = {
            x: origin.x + ux * r,
            y: Math.max(minY, Math.min(maxY, origin.y + uy * r)),
            z: origin.z + uz * r
        };
        if (isPassable(dimension, candidate, checkHead)) return candidate;
    }
    return { ...currentLoc };
}

export function createAbsoluteBoundary({
    manaPool,
    getEntitiesSafe,
    isHelperEntity,
    spawnParticleSafe,
    isChronosFrozen,
    isGravitationPulling,
    buildUnitRing
}) {
    const sessions = new Map(); // playerId -> active session
    const ownedProjectiles = new Map(); // entityId -> ownerPlayerId
    const ownedEntities = new Map(); // entityId -> ownerPlayerId
    const releasedProjectiles = new Map(); // entityId -> expiryTick (prevents dropping/re-capture ping-pong)
    const ringOuter = buildUnitRing(20);
    const ringInner = buildUnitRing(12);
    const ringOrbital = buildUnitRing(16);

    function ensureEffects(player) {
        for (const spec of BOUNDARY_EFFECTS) {
            try {
                const existing = player.getEffect(spec.id);
                if (spec.id === "resistance" && existing?.amplifier > spec.amplifier) continue;
                const needsApply =
                    !existing ||
                    existing.amplifier < spec.amplifier ||
                    (existing.duration >= 0 && existing.duration < 1000000);
                if (needsApply) {
                    player.addEffect(spec.id, UNLIMITED_EFFECT_TICKS, {
                        amplifier: spec.amplifier,
                        showParticles: false
                    });
                }
            } catch {
                /* Effect unavailable while player transitions dimension/life. */
            }
        }
    }

    function clearEffects(player) {
        for (const spec of BOUNDARY_EFFECTS) {
            try {
                if (spec.id === "resistance" && player.getEffect(spec.id)?.amplifier > spec.amplifier) continue;
                player.removeEffect(spec.id);
            } catch {}
        }
    }

    function emitInterceptFeedback(session, dim, at, tick) {
        spawnParticleSafe(dim, "aethelgard:boundary_intercept", at);
        spawnParticleSafe(dim, "minecraft:endrod", at);
        if (tick - session.lastFeedbackTick >= FEEDBACK_COOLDOWN_TICKS) {
            session.lastFeedbackTick = tick;
            playSoundAt(dim, "block.amethyst_block.resonate", at, { pitch: 1.55, volume: 0.7, maxDistance: 24 });
        }
    }

    function releaseProjectile(session, id, record, tick = 0, { checkPath = false, currentOrigin = null } = {}) {
        session.capturedProjectiles.delete(id);
        if (ownedProjectiles.get(id) === session.playerId) ownedProjectiles.delete(id);
        const ent = record?.entity;
        if (!valid(ent)) return;
        try {
            const dim = ent.dimension;
            ent.clearVelocity();
            const safeToLaunch =
                checkPath &&
                currentOrigin &&
                rayMissesSphere(
                    record.anchorLoc,
                    record.savedVelocity,
                    currentOrigin,
                    BOUNDARY_CONFIG.releaseRadius + 0.15
                );
            if (safeToLaunch) {
                ent.applyImpulse(record.savedVelocity);
            } else if (ZERO_GRAVITY_PROJECTILES.has(ent.typeId)) {
                // Prevent zero-gravity fireballs/wind charges from hovering forever or chasing the retreating caster
                ent.applyImpulse({ x: 0, y: -0.25, z: 0 });
            } else {
                // Gravity projectiles (arrows, tridents, snowballs) fall naturally onto the ground where stopped
                releasedProjectiles.set(id, tick + BOUNDARY_CONFIG.releaseIgnoreTicks);
            }
            if (dim) spawnParticleSafe(dim, "minecraft:endrod", ent.location);
        } catch {
            /* Projectile may have hit or unloaded simultaneously. */
        }
    }

    function releaseCapturedEntity(session, id, record) {
        session.capturedEntities.delete(id);
        if (ownedEntities.get(id) === session.playerId) ownedEntities.delete(id);
        const ent = record?.entity;
        if (!valid(ent)) return;
        try {
            if (record.appliedSlowness && !isChronosFrozen(id)) {
                try {
                    ent.removeEffect("slowness");
                } catch {}
            }
            if (!record.isLiving && record.savedVelocity) {
                try {
                    ent.clearVelocity();
                    ent.applyImpulse(record.savedVelocity);
                } catch {}
            }
        } catch {
            /* Target removed or unloaded. */
        }
    }

    function releaseAll(session, tick = 0) {
        for (const [id, record] of session.capturedProjectiles) {
            releaseProjectile(session, id, record, tick, { checkPath: false });
        }
        for (const [id, record] of session.capturedEntities) {
            releaseCapturedEntity(session, id, record);
        }
    }

    function deactivate(playerId, { clearBuffs = true, sound = false, notifyReason = "" } = {}) {
        const session = sessions.get(playerId);
        if (!session) return false;
        sessions.delete(playerId);
        const player = session.player;
        releaseAll(session);
        if (valid(player)) {
            if (clearBuffs) clearEffects(player);
            if (notifyReason) notifySkill(player, SKILL_NAMES.absoluteBoundary, notifyReason);
            if (sound) playSoundAt(player.dimension, "beacon.deactivate", player.location, { pitch: 1.5 });
        }
        return true;
    }

    function toggle(player) {
        if (!valid(player)) return false;
        const playerId = player.id;
        if (sessions.has(playerId)) {
            deactivate(playerId, { clearBuffs: true, sound: true });
            return false;
        }
        const currentMana = manaPool.get(player);
        if (currentMana < BOUNDARY_CONFIG.manaPerSecond) {
            notifyInsufficientMana(player, SKILL_NAMES.absoluteBoundary, BOUNDARY_CONFIG.manaPerSecond);
            playSoundFor(player, "note.bass", { pitch: 0.5 });
            return false;
        }
        const loc = player.location;
        sessions.set(playerId, {
            player,
            playerId,
            dimensionId: player.dimension.id,
            origin: casterCenter(loc),
            capturedProjectiles: new Map(),
            capturedEntities: new Map(),
            lastFeedbackTick: -999
        });
        ensureEffects(player);
        playSoundAt(player.dimension, "beacon.activate", loc, { pitch: 1.5 });
        return true;
    }

    function renderField(dim, pLoc, tick) {
        if (tick % 2 !== 0) return;
        const py = pLoc.y + 0.1;
        const aOuter = tick * 0.12;
        const aInner = tick * -0.18;
        const cosO = Math.cos(aOuter),
            sinO = Math.sin(aOuter);
        const cosI = Math.cos(aInner),
            sinI = Math.sin(aInner);
        const cx = pLoc.x,
            cz = pLoc.z;

        // Ground perimeter ring at exact 3.5-block boundary radius
        for (let i = 0; i < ringOuter.count; i++) {
            const cosA = cosO * ringOuter.cos[i] - sinO * ringOuter.sin[i];
            const sinA = sinO * ringOuter.cos[i] + cosO * ringOuter.sin[i];
            const fx = cx + cosA * BOUNDARY_CONFIG.radius;
            const fz = cz + sinA * BOUNDARY_CONFIG.radius;
            spawnParticleSafe(dim, i % 2 === 0 ? "aethelgard:boundary_mote" : "minecraft:dragon_breath_trail", {
                x: fx,
                y: py,
                z: fz
            });
        }

        // Inner spatial core ring around feet
        for (let i = 0; i < ringInner.count; i++) {
            const cosA = cosI * ringInner.cos[i] - sinI * ringInner.sin[i];
            const sinA = sinI * ringInner.cos[i] + cosI * ringInner.sin[i];
            spawnParticleSafe(dim, "aethelgard:boundary_mote", { x: cx + cosA * 1.25, y: py, z: cz + sinA * 1.25 });
        }

        // Rotating 3D tilted spherical domain halo around chest height
        if (tick % 4 === 0) {
            const orbitSpin = tick * 0.1;
            const cy = pLoc.y + 1.05;
            for (let i = 0; i < ringOrbital.count; i += 2) {
                const a = orbitSpin + (i * TWO_PI) / ringOrbital.count;
                const ox = Math.cos(a) * BOUNDARY_CONFIG.wallRadius;
                const oz = Math.sin(a) * BOUNDARY_CONFIG.wallRadius;
                const oy = Math.sin(a * 2 + tick * 0.08) * 1.45;
                spawnParticleSafe(dim, "aethelgard:boundary_mote", { x: cx + ox, y: cy + oy, z: cz + oz });
            }
        }
    }

    function stepHeldEntities(session, dim, pLoc, origin, tick) {
        // 1. Keep captured projectiles pinned motionless at their fixed world spot (never dragged with caster);
        //    release cleanly once outside releaseRadius or if caster steps inside personal hitbox.
        for (const [id, record] of session.capturedProjectiles) {
            const ent = record.entity;
            if (!valid(ent) || ent.dimension.id !== dim.id || isChronosFrozen(id)) {
                session.capturedProjectiles.delete(id);
                if (ownedProjectiles.get(id) === session.playerId) ownedProjectiles.delete(id);
                continue;
            }
            const dFromOrigin = dist3(record.anchorLoc, origin);
            const horiz = Math.hypot(record.anchorLoc.x - origin.x, record.anchorLoc.z - origin.z);
            const vert = Math.abs(record.anchorLoc.y - origin.y);
            if (dFromOrigin > BOUNDARY_CONFIG.releaseRadius) {
                releaseProjectile(session, id, record, tick, { checkPath: true, currentOrigin: origin });
                continue;
            }
            if (horiz < 0.85 && vert < 1.1) {
                releaseProjectile(session, id, record, tick, { checkPath: false });
                continue;
            }
            try {
                ent.clearVelocity();
                const cur = ent.location;
                const a = record.anchorLoc;
                if (Math.abs(cur.x - a.x) > 0.01 || Math.abs(cur.y - a.y) > 0.01 || Math.abs(cur.z - a.z) > 0.01) {
                    ent.teleport(a, { dimension: dim, rotation: record.savedRotation, keepVelocity: false });
                }
                if (tick % 6 === 0) spawnParticleSafe(dim, "aethelgard:boundary_mote", a);
            } catch {
                session.capturedProjectiles.delete(id);
                if (ownedProjectiles.get(id) === session.playerId) ownedProjectiles.delete(id);
            }
        }

        // 2. Release captured mobs & non-projectile threats once caster moves outside releaseRadius
        for (const [id, record] of session.capturedEntities) {
            const ent = record.entity;
            if (
                !valid(ent) ||
                ent.dimension.id !== dim.id ||
                isChronosFrozen(id) ||
                isGravitationPulling(session.playerId, id)
            ) {
                releaseCapturedEntity(session, id, record);
                continue;
            }
            if (record.isLiving && (ent.getComponent("minecraft:health")?.currentValue ?? 0) <= 0) {
                releaseCapturedEntity(session, id, record);
                continue;
            }
            const center = entityBodyCenter(ent, origin);
            const d = dist3(center, origin);
            if (d > BOUNDARY_CONFIG.releaseRadius) {
                releaseCapturedEntity(session, id, record);
                continue;
            }
            // Hold halted cleanly inside the field without drifting inward
            try {
                if (d < BOUNDARY_CONFIG.wallRadius - 0.05) {
                    const use3D = Math.abs(ent.location.y - pLoc.y) > 1.8;
                    const dir = use3D
                        ? { x: center.x - origin.x, y: center.y - origin.y, z: center.z - origin.z }
                        : { x: ent.location.x - pLoc.x, y: 0, z: ent.location.z - pLoc.z };
                    const base = use3D ? origin : { x: pLoc.x, y: ent.location.y, z: pLoc.z };
                    const dirMag = Math.hypot(dir.x, dir.y, dir.z);
                    const safeDir = dirMag > 1e-4 ? dir : { x: 1, y: 0, z: 0 };
                    const target = safeShellPoint(
                        dim,
                        base,
                        safeDir,
                        BOUNDARY_CONFIG.wallRadius,
                        ent.location,
                        record.isLiving
                    );
                    ent.teleport(target, { dimension: dim, keepVelocity: false });
                }
                ent.clearVelocity();
                if (record.isLiving && tick % 3 === 0) {
                    ent.addEffect("slowness", ENTITY_STASIS_SLOWNESS_TICKS, { amplifier: 255, showParticles: false });
                    record.appliedSlowness = true;
                }
            } catch {
                releaseCapturedEntity(session, id, record);
            }
        }
    }

    function scanIncomingThreats(session, dim, pLoc, origin, tick) {
        const nearby = getEntitiesSafe(dim, origin, BOUNDARY_CONFIG.scanRadius);
        for (const ent of nearby) {
            try {
                if (!valid(ent) || ent.id === session.playerId || isHelperEntity(ent)) continue;
                const typeId = ent.typeId;
                if (typeId === "minecraft:item" || typeId === "minecraft:xp_orb" || typeId === "minecraft:armor_stand")
                    continue;
                if (isChronosFrozen(ent.id) || isGravitationPulling(session.playerId, ent.id)) continue;

                if (isProjectile(ent)) {
                    if (session.capturedProjectiles.has(ent.id) || ownedProjectiles.has(ent.id)) continue;
                    const ignoreUntil = releasedProjectiles.get(ent.id);
                    if (ignoreUntil !== undefined) {
                        if (tick < ignoreUntil) continue;
                        releasedProjectiles.delete(ent.id);
                    }
                    const loc = ent.location;
                    const vel = safeVelocity(ent);
                    const speed = Math.hypot(vel.x, vel.y, vel.z);
                    const d = dist3(loc, origin);

                    // Ignore static or already-falling dropped projectiles
                    if (speed < 0.03) continue;
                    if (vel.y < -0.02 && Math.hypot(vel.x, vel.z) < 0.08) continue;

                    const toCaster = { x: origin.x - loc.x, y: origin.y - loc.y, z: origin.z - loc.z };
                    const inwardDot = vel.x * toCaster.x + vel.y * toCaster.y + vel.z * toCaster.z;
                    // Allow caster's own outgoing arrows/tridents/pearls to fly cleanly outward
                    if (speed >= 0.04 && inwardDot < -0.05) continue;

                    const nextLoc = { x: loc.x + vel.x, y: loc.y + vel.y, z: loc.z + vel.z };
                    const closest = pointSegmentClosest(origin, loc, nextLoc);
                    const segDist = dist3(closest, origin);

                    if (
                        d <= BOUNDARY_CONFIG.captureRadius ||
                        (segDist <= BOUNDARY_CONFIG.captureRadius && inwardDot > 0)
                    ) {
                        const rot = safeRotation(ent);
                        const savedVelocity =
                            speed >= 0.04
                                ? clampSpeed(vel)
                                : (() => {
                                      const fwd = forwardFromRotation(rot);
                                      return {
                                          x: fwd.x * FALLBACK_LAUNCH_SPEED,
                                          y: fwd.y * FALLBACK_LAUNCH_SPEED,
                                          z: fwd.z * FALLBACK_LAUNCH_SPEED
                                      };
                                  })();
                        // Freeze at exact point of entry if comfortably inside outer shell; only project out if it tunneled deep in 1 tick
                        let anchorLoc;
                        if (d >= 2.2 && d <= BOUNDARY_CONFIG.captureRadius && isPassable(dim, loc, false)) {
                            anchorLoc = { ...loc };
                        } else {
                            const shellDir =
                                d > 0.25
                                    ? { x: loc.x - origin.x, y: loc.y - origin.y, z: loc.z - origin.z }
                                    : { x: -savedVelocity.x, y: -savedVelocity.y, z: -savedVelocity.z };
                            anchorLoc = safeShellPoint(dim, origin, shellDir, BOUNDARY_CONFIG.wallRadius, loc, false);
                        }

                        session.capturedProjectiles.set(ent.id, {
                            entity: ent,
                            savedVelocity,
                            savedRotation: rot,
                            anchorLoc,
                            capturedTick: tick
                        });
                        ownedProjectiles.set(ent.id, session.playerId);
                        ent.clearVelocity();
                        ent.teleport(anchorLoc, { dimension: dim, rotation: rot, keepVelocity: false });
                        emitInterceptFeedback(session, dim, anchorLoc, tick);
                    }
                    continue;
                }

                // Mobs, players, and dynamic hazards inside radius
                if (session.capturedEntities.has(ent.id) || ownedEntities.has(ent.id)) continue;
                const living = isLiving(ent);
                if (!living && !DYNAMIC_HAZARDS.has(typeId)) continue;
                if (living && (ent.getComponent("minecraft:health")?.currentValue ?? 0) <= 0) continue;

                const center = entityBodyCenter(ent, origin);
                const d = dist3(center, origin);
                if (d <= BOUNDARY_CONFIG.captureRadius) {
                    const vel = safeVelocity(ent);
                    const speed = Math.hypot(vel.x, vel.y, vel.z);
                    const savedVelocity = !living && speed >= 0.03 ? clampSpeed(vel) : null;

                    const use3D = Math.abs(ent.location.y - pLoc.y) > 1.8;
                    const dir = use3D
                        ? { x: center.x - origin.x, y: center.y - origin.y, z: center.z - origin.z }
                        : { x: ent.location.x - pLoc.x, y: 0, z: ent.location.z - pLoc.z };
                    const base = use3D ? origin : { x: pLoc.x, y: ent.location.y, z: pLoc.z };
                    const dirMag = Math.hypot(dir.x, dir.y, dir.z);
                    const safeDir = dirMag > 1e-4 ? dir : { x: 1, y: 0, z: 0 };
                    const targetLoc =
                        d < BOUNDARY_CONFIG.wallRadius - 0.05
                            ? safeShellPoint(dim, base, safeDir, BOUNDARY_CONFIG.wallRadius, ent.location, living)
                            : { ...ent.location };

                    const record = {
                        entity: ent,
                        isLiving: living,
                        savedVelocity,
                        appliedSlowness: false,
                        capturedTick: tick
                    };
                    session.capturedEntities.set(ent.id, record);
                    ownedEntities.set(ent.id, session.playerId);

                    if (d < BOUNDARY_CONFIG.wallRadius - 0.05) {
                        ent.teleport(targetLoc, { dimension: dim, keepVelocity: false });
                    }
                    ent.clearVelocity();
                    if (living) {
                        ent.addEffect("slowness", ENTITY_STASIS_SLOWNESS_TICKS, {
                            amplifier: 255,
                            showParticles: false
                        });
                        record.appliedSlowness = true;
                    }
                    emitInterceptFeedback(session, dim, center, tick);
                }
            } catch {
                /* Individual entity failures must not disrupt barrier protection. */
            }
        }
    }

    function pruneReleased(tick) {
        if (tick % 40 === 0 && releasedProjectiles.size > 0) {
            for (const [rid, exp] of releasedProjectiles) {
                if (tick >= exp) releasedProjectiles.delete(rid);
            }
        }
    }

    function updatePlayer(player, tick, scan = undefined) {
        const playerId = player.id;
        const session = sessions.get(playerId);
        if (!session) return false;

        session.player = player;
        const dim = player.dimension;
        if (session.dimensionId !== dim.id) {
            session.dimensionId = dim.id;
            releaseAll(session, tick);
        }
        const currentMana = manaPool.get(player, scan);
        if (tick % BOUNDARY_CONFIG.drainIntervalTicks === 0) {
            if (currentMana >= 1) {
                manaPool.spend(player, 1, scan);
            } else {
                deactivate(playerId, {
                    clearBuffs: true,
                    sound: true,
                    notifyReason: "Deactivated because you ran out of mana."
                });
                return false;
            }
        }

        ensureEffects(player);
        const pLoc = player.location;
        const origin = casterCenter(pLoc);
        session.origin = origin;

        renderField(dim, pLoc, tick);
        stepHeldEntities(session, dim, pLoc, origin, tick);
        scanIncomingThreats(session, dim, pLoc, origin, tick);
        return true;
    }

    function forgetEntity(entityId) {
        releasedProjectiles.delete(entityId);
        const projOwner = ownedProjectiles.get(entityId);
        if (projOwner) {
            ownedProjectiles.delete(entityId);
            sessions.get(projOwner)?.capturedProjectiles.delete(entityId);
        }
        const entOwner = ownedEntities.get(entityId);
        if (entOwner) {
            ownedEntities.delete(entityId);
            sessions.get(entOwner)?.capturedEntities.delete(entityId);
        }
    }

    function releaseCaptured(playerId) {
        const session = sessions.get(playerId);
        if (session) releaseAll(session);
    }

    function clearAll(playerId, { clearBuffs = true, sound = false } = {}) {
        return deactivate(playerId, { clearBuffs, sound });
    }

    return {
        toggle,
        updatePlayer,
        pruneReleased,
        releaseCaptured,
        clear: clearAll,
        forgetEntity,
        clearEffects,
        isActive: playerId => sessions.has(playerId)
    };
}
