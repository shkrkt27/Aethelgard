import { ECHO_ENTITY_ID } from "../core/helper_entities.js";
import { distance } from "../core/spatial.js";
import { isEntityValid as valid } from "../core/entity_utils.js";
import { SPELL_COST } from "../core/mana.js";
import { notifyInsufficientMana, notifySkill, SKILL_NAMES } from "../core/skill_notifications.js";
import { playSoundAt, playSoundFor } from "../core/spell_audio.js";
// Autonomous, non-living astral companions. Target acquisition and 10s
// Mark Target tracking are delegated to the centralized target selector.
const ECHO_CONFIG = Object.freeze({
    manaCost: SPELL_COST.echoesOfRuin,
    durationTicks: 3600,
    damage: 1.5,
    burnSeconds: 5,
    targetRange: 32,
    projectileLeash: 48,
    projectileSpeed: 1.4,
    turnFactor: 0.3,
    projectileLifetime: 80,
    maxProjectiles: 12,
    shotIntervalTicks: 12,
    scanIntervalTicks: 10,
    recoveryRetryTicks: 10
});

const FORMATION = [
    { side: -1.45, back: 1.8, height: 0.25 },
    { side: 0, back: 2.65, height: 0.55 },
    { side: 1.45, back: 1.8, height: 0.25 }
];

function normalise(vector) {
    const length = Math.hypot(vector.x, vector.y, vector.z);
    return length > 0.0001
        ? { x: vector.x / length, y: vector.y / length, z: vector.z / length }
        : { x: 0, y: 0, z: 1 };
}
function aimPoint(entity) {
    const feet = entity.location,
        head = entity.getHeadLocation();
    return { x: feet.x, y: (feet.y + head.y) / 2, z: feet.z };
}
function facing(origin, target) {
    const dx = target.x - origin.x,
        dy = target.y - origin.y,
        dz = target.z - origin.z;
    return { x: (-Math.atan2(dy, Math.hypot(dx, dz)) * 180) / Math.PI, y: (-Math.atan2(dx, dz) * 180) / Math.PI };
}
function removeEcho(entity) {
    try {
        entity.remove();
    } catch (e) {
        try {
            entity.triggerEvent("aethelgard:despawn");
        } catch {}
    }
}
function availableEcho(entity) {
    if (!valid(entity)) return false;
    try {
        const health = entity.getComponent("minecraft:health");
        return !health || health.currentValue > 0;
    } catch (e) {
        return false;
    }
}

export function createEchoesOfRuin({
    world,
    manaPool,
    activeCasting,
    targetSelector,
    spawnParticleSafe,
    igniteFireSafe
}) {
    const sessions = new Map();
    let tick = 0;

    function locationFor(player, slot) {
        const yaw = (player.getRotation().y * Math.PI) / 180;
        const forwardX = -Math.sin(yaw),
            forwardZ = Math.cos(yaw);
        const offset = FORMATION[slot],
            loc = player.location;
        return {
            x: loc.x - forwardX * offset.back + forwardZ * offset.side,
            y: loc.y + offset.height + Math.sin(tick * 0.12 + slot * 2.094) * 0.12,
            z: loc.z - forwardZ * offset.back - forwardX * offset.side
        };
    }

    function spawnMember(player, slot) {
        let echo;
        try {
            echo = player.dimension.spawnEntity(ECHO_ENTITY_ID, locationFor(player, slot));
            if (!availableEcho(echo)) throw new Error("Echo spawn failed");
            echo.setRotation(player.getRotation());
            return echo;
        } catch (e) {
            removeEcho(echo);
            return null;
        }
    }

    function recoverMembers(session, player) {
        for (let slot = 0; slot < FORMATION.length; slot++) {
            if (availableEcho(session.members[slot])) continue;
            removeEcho(session.members[slot]);
            session.members[slot] = null;
            if (tick < session.retryAt[slot]) continue;
            session.members[slot] = spawnMember(player, slot);
            session.retryAt[slot] = session.members[slot] ? 0 : tick + ECHO_CONFIG.recoveryRetryTicks;
        }
    }

    function clear(playerId, reason = "", player = null) {
        const session = sessions.get(playerId);
        if (!session) return;
        sessions.delete(playerId);
        session.projectiles.length = 0;
        for (const echo of session.members) removeEcho(echo);
        if (reason && valid(player)) {
            playSoundFor(player, "beacon.deactivate", { pitch: 1.2 });
        }
    }

    function toggle(player) {
        if (activeCasting.has(player.id)) return false;
        if (sessions.has(player.id)) {
            clear(player.id, "dismissed", player);
            return true;
        }
        const mana = manaPool.get(player);
        if (mana < ECHO_CONFIG.manaCost) {
            notifyInsufficientMana(player, SKILL_NAMES.echoesOfRuin, ECHO_CONFIG.manaCost);
            playSoundFor(player, "note.bass", { pitch: 0.5 });
            return false;
        }
        const members = [];
        try {
            for (let slot = 0; slot < FORMATION.length; slot++) {
                const echo = spawnMember(player, slot);
                if (!echo) throw new Error("Echo spawn failed");
                members.push(echo);
            }
        } catch (e) {
            for (const echo of members) removeEcho(echo);
            notifySkill(
                player,
                SKILL_NAMES.echoesOfRuin,
                "Summoning failed. Check that both packs are enabled. No mana was spent."
            );
            playSoundFor(player, "note.bass", { pitch: 0.5 });
            return false;
        }
        sessions.set(player.id, {
            members,
            dimension: player.dimension,
            expiresAt: tick + ECHO_CONFIG.durationTicks,
            target: null,
            projectiles: [],
            nextScanTick: 0,
            nextShotTick: tick + 1,
            nextSlot: 0,
            lastMarkVersion: targetSelector.getMarkVersion(player.id),
            retryAt: FORMATION.map(() => 0)
        });
        manaPool.spend(player, ECHO_CONFIG.manaCost);
        playSoundAt(player.dimension, "beacon.activate", player.location, { pitch: 1.25 });
        for (const echo of members) spawnParticleSafe(player.dimension, "minecraft:endrod", echo.location);
        return true;
    }

    function eligible(mob, player, range) {
        return targetSelector.isValidTarget(player, mob, {
            origin: player.location,
            dimensionId: player.dimension.id,
            maxDistance: range
        });
    }

    function selectTarget(player) {
        const origin = player.location;
        let best = null,
            nearest = Infinity,
            priority = 0;
        for (const mob of targetSelector.getTargetsInRange(player, ECHO_CONFIG.targetRange)) {
            const d = distance(mob.location, origin);
            if (d > nearest) continue;
            const order = targetSelector.getMarkOrder(player.id, mob.id);
            if (d < nearest || order > priority) {
                best = mob;
                nearest = d;
                priority = order;
            }
        }
        return best;
    }

    function launch(session) {
        if (session.projectiles.length >= ECHO_CONFIG.maxProjectiles) return;
        const slot = session.nextSlot,
            echo = session.members[slot];
        session.nextSlot = (slot + 1) % FORMATION.length;
        if (!availableEcho(echo)) return;
        const feet = echo.location;
        const origin = { x: feet.x, y: feet.y + 1.45, z: feet.z },
            target = aimPoint(session.target);
        try {
            echo.setRotation(facing(origin, target));
        } catch (e) {
            removeEcho(echo);
            session.members[slot] = null;
            session.retryAt[slot] = 0;
            return;
        }
        session.projectiles.push({
            loc: origin,
            target: session.target,
            direction: normalise({ x: target.x - origin.x, y: target.y - origin.y, z: target.z - origin.z }),
            age: 0,
            hitIds: new Set(),
            piercedTarget: false
        });
        try {
            echo.playAnimation("animation.aethelgard.echo_fire");
        } catch {}
        playSoundAt(session.dimension, "mob.blaze.shoot", origin, { pitch: 1.5 + slot * 0.1 });
    }

    function stepProjectile(projectile, session, player, activeMobBounds) {
        const loc = projectile.loc;
        if (
            ++projectile.age > ECHO_CONFIG.projectileLifetime ||
            distance(loc, player.location) > ECHO_CONFIG.projectileLeash
        )
            return false;
        const target = projectile.target;
        if (!projectile.piercedTarget && target && eligible(target, player, ECHO_CONFIG.projectileLeash)) {
            const point = aimPoint(target);
            const wanted = normalise({ x: point.x - loc.x, y: point.y - loc.y, z: point.z - loc.z });
            const blend = ECHO_CONFIG.turnFactor;
            projectile.direction = normalise({
                x: projectile.direction.x * (1 - blend) + wanted.x * blend,
                y: projectile.direction.y * (1 - blend) + wanted.y * blend,
                z: projectile.direction.z * (1 - blend) + wanted.z * blend
            });
        } else {
            projectile.target = null;
        }
        const direction = projectile.direction,
            steps = Math.ceil(ECHO_CONFIG.projectileSpeed / 0.4);
        const step = ECHO_CONFIG.projectileSpeed / steps;
        for (let i = 0; i < steps; i++) {
            loc.x += direction.x * step;
            loc.y += direction.y * step;
            loc.z += direction.z * step;
            for (let m = 0; m < activeMobBounds.length; m++) {
                const entry = activeMobBounds[m];
                if (projectile.hitIds.has(entry.id)) continue;
                try {
                    const feet = entry.feet;
                    if (
                        Math.hypot(feet.x - loc.x, feet.z - loc.z) <= 0.8 &&
                        loc.y >= entry.minY &&
                        loc.y <= entry.maxY
                    ) {
                        const mob = entry.mob;
                        projectile.hitIds.add(entry.id);
                        targetSelector.ignoreAutomatedDamage(player.id, entry.id);
                        try {
                            mob.applyDamage(ECHO_CONFIG.damage, { cause: "magic", damagingEntity: player });
                        } catch {}
                        try {
                            mob.setOnFire(ECHO_CONFIG.burnSeconds);
                        } catch {}
                        igniteFireSafe(session.dimension, feet);
                        spawnParticleSafe(session.dimension, "minecraft:blue_flame_particle", loc);
                        spawnParticleSafe(session.dimension, "minecraft:endrod", loc);
                        if (entry.id === projectile.target?.id) projectile.piercedTarget = true;
                    }
                } catch {}
            }
        }
        spawnParticleSafe(session.dimension, "minecraft:blue_flame_particle", loc);
        if (projectile.age % 4 === 0) spawnParticleSafe(session.dimension, "minecraft:endrod", loc);
        return true;
    }

    function forgetEntity(entityId) {
        for (const session of sessions.values()) {
            for (let slot = 0; slot < session.members.length; slot++) {
                if (session.members[slot]?.id !== entityId) continue;
                removeEcho(session.members[slot]);
                session.members[slot] = null;
                session.retryAt[slot] = 0;
            }
            if (session.target?.id === entityId) {
                session.target = null;
                session.nextScanTick = 0;
            }
            for (const projectile of session.projectiles)
                if (projectile.target?.id === entityId) projectile.target = null;
        }
    }

    function update(online) {
        tick++;
        if (!sessions.size) return;

        for (const [owner, session] of sessions) {
            const player = online.get(owner);
            if (!valid(player)) {
                clear(owner);
                continue;
            }
            if (tick >= session.expiresAt) {
                clear(owner, "ended", player);
                continue;
            }
            try {
                if (
                    (player.getComponent("minecraft:health")?.currentValue ?? 0) <= 0 ||
                    player.dimension.id !== session.dimension.id
                ) {
                    clear(owner, "ended", player);
                    continue;
                }
                recoverMembers(session, player);
                const markVersion = targetSelector.getMarkVersion(owner);
                if (markVersion !== session.lastMarkVersion) {
                    session.lastMarkVersion = markVersion;
                    session.nextScanTick = 0;
                }
                if (
                    tick >= session.nextScanTick ||
                    (session.target && !eligible(session.target, player, ECHO_CONFIG.targetRange))
                ) {
                    session.target = selectTarget(player);
                    session.nextScanTick = tick + ECHO_CONFIG.scanIntervalTicks;
                }
                if (tick % 2 === 0) {
                    for (let slot = 0; slot < session.members.length; slot++) {
                        const echo = session.members[slot];
                        if (!availableEcho(echo)) continue;
                        const loc = locationFor(player, slot);
                        const rotation = session.target
                            ? facing({ x: loc.x, y: loc.y + 1.45, z: loc.z }, aimPoint(session.target))
                            : player.getRotation();
                        try {
                            echo.teleport(loc, { dimension: session.dimension, rotation });
                        } catch (e) {
                            removeEcho(echo);
                            session.members[slot] = null;
                            session.retryAt[slot] = tick + 1;
                            continue;
                        }
                        if (tick % 10 === 0) spawnParticleSafe(session.dimension, "minecraft:endrod", loc);
                    }
                }
                if (activeCasting.has(owner)) {
                    session.projectiles.length = 0;
                    continue;
                }
                if (session.target && tick >= session.nextShotTick) {
                    launch(session);
                    session.nextShotTick = tick + ECHO_CONFIG.shotIntervalTicks;
                }
                if (session.projectiles.length) {
                    const rawMobs = targetSelector.getTargetsInRange(player, ECHO_CONFIG.projectileLeash);
                    const activeMobBounds = [];
                    for (let m = 0; m < rawMobs.length; m++) {
                        const mob = rawMobs[m];
                        try {
                            const feet = mob.location,
                                head = mob.getHeadLocation();
                            activeMobBounds.push({
                                mob,
                                id: mob.id,
                                feet,
                                minY: feet.y - 0.3,
                                maxY: Math.max(head.y, feet.y + 0.5) + 0.3
                            });
                        } catch {}
                    }
                    let writeIdx = 0;
                    for (let p = 0; p < session.projectiles.length; p++) {
                        const projectile = session.projectiles[p];
                        let aliveProj = false;
                        try {
                            aliveProj = stepProjectile(projectile, session, player, activeMobBounds);
                        } catch (e) {
                            aliveProj = false;
                        }
                        if (aliveProj) session.projectiles[writeIdx++] = projectile;
                    }
                    session.projectiles.length = writeIdx;
                }
            } catch (e) {
                // A stale entity/block reference must not dismiss the skill.
                session.target = null;
                session.projectiles.length = 0;
                session.nextScanTick = tick + ECHO_CONFIG.scanIntervalTicks;
            }
        }
    }

    function remainingSeconds(playerId) {
        const session = sessions.get(playerId);
        return session ? Math.ceil(Math.max(0, session.expiresAt - tick) / 20) : undefined;
    }
    function cleanOrphans() {
        const owned = new Set();
        for (const session of sessions.values())
            for (const echo of session.members) if (availableEcho(echo)) owned.add(echo.id);
        for (const id of ["overworld", "nether", "the_end"]) {
            try {
                for (const entity of world.getDimension(id).getEntities({ type: ECHO_ENTITY_ID }))
                    if (!owned.has(entity.id)) removeEcho(entity);
            } catch {}
        }
    }
    return {
        toggle,
        update,
        remainingSeconds,
        clear,
        forgetEntity,
        cleanOrphans,
        isActive: playerId => sessions.has(playerId)
    };
}
