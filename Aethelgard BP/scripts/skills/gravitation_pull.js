import { SPELL_COST } from "../core/mana.js";

export const GRAVITATION_CONFIG = Object.freeze({
    manaCost: SPELL_COST.gravitationPull,
    radius: 20,
    durationTicks: 36,
    stopDistance: 1.8,
    arrivalTolerance: 0.08,
    baseSpeedLimit: 1.15,
    maxSpeed: 1.9,
    approachFactor: 0.35,
    maxGroundLiftSpeed: 0.4,
    maxAirborneVerticalSpeed: 1.05,
    particleIntervalTicks: 3,
    maxVisualTargets: 12
});

const TWO_PI = Math.PI * 2;
const WHITE_SMOKE = "minecraft:white_smoke_particle";

function valid(entity) {
    try {
        return !!entity && (typeof entity.isValid === "function" ? entity.isValid() : entity.isValid !== false);
    } catch (e) { return false; }
}

function distance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function clamp(value, limit) {
    return Math.max(-limit, Math.min(limit, value));
}

// Velocity feedback, in blocks/tick. A far target receives a stronger inward
// impulse; near melee range we cancel momentum instead of adding another kick.
// Only velocity changes: collision, gravity and terrain remain Minecraft's.
export function calculatePullImpulse(origin, location, velocity, onGround = false) {
    const dx = origin.x - location.x;
    const dz = origin.z - location.z;
    const horizontalDistance = Math.hypot(dx, dz);
    const gap = Math.max(0, horizontalDistance - GRAVITATION_CONFIG.stopDistance);
    const dy = origin.y - location.y;
    const arrived = gap <= GRAVITATION_CONFIG.arrivalTolerance && Math.abs(dy) <= 1.5;
    const rangeFraction = Math.min(1, gap / (GRAVITATION_CONFIG.radius - GRAVITATION_CONFIG.stopDistance));
    const speedLimit = GRAVITATION_CONFIG.baseSpeedLimit +
        (GRAVITATION_CONFIG.maxSpeed - GRAVITATION_CONFIG.baseSpeedLimit) * rangeFraction;
    const speed = arrived ? 0 : Math.min(speedLimit, gap * GRAVITATION_CONFIG.approachFactor);
    const scale = horizontalDistance > 0.0001 ? speed / horizontalDistance : 0;

    // Preserve vertical motion on level ground. Airborne targets and targets
    // on lower ledges can close the height gap with the caster.
    const adjustVertical = !onGround || dy > 0.5;
    const verticalLimit = onGround ? GRAVITATION_CONFIG.maxGroundLiftSpeed : GRAVITATION_CONFIG.maxAirborneVerticalSpeed;
    const verticalSpeed = arrived ? 0 : clamp(dy * 0.25, verticalLimit);
    return {
        impulse: {
            x: dx * scale - velocity.x,
            y: adjustVertical ? verticalSpeed - velocity.y : 0,
            z: dz * scale - velocity.z
        },
        arrived
    };
}

export function createGravitationPull({
    manaPool, activeCasting, targetSelector, spawnParticleSafe, playLoudSound,
    isFrozenEntity = () => false
}) {
    const sessions = new Map();
    // A target can belong to one pull at a time; two casters must not stack forces.
    const targetOwners = new Map();

    function eligible(player, target) {
        try {
            return targetSelector.isValidLivingCandidate(target, player.id) &&
                targetSelector.isMarked(player.id, target.id) &&
                target.dimension.id === player.dimension.id &&
                distance(target.location, player.location) <= GRAVITATION_CONFIG.radius &&
                !isFrozenEntity(target.id);
        } catch (e) { return false; }
    }

    function releaseTarget(session, targetId) {
        session.targets.delete(targetId);
        if (targetOwners.get(targetId) === session.playerId) targetOwners.delete(targetId);
    }

    function cancel(playerId) {
        const session = sessions.get(playerId);
        if (!session) return;
        for (const targetId of session.targets.keys()) releaseTarget(session, targetId);
        sessions.delete(playerId);
        activeCasting.delete(playerId);
    }

    function particles(session, player) {
        const origin = player.location;
        const progress = session.age / GRAVITATION_CONFIG.durationTicks;
        const radius = GRAVITATION_CONFIG.radius * (1 - progress) + GRAVITATION_CONFIG.stopDistance * progress;
        for (let i = 0; i < 16; i++) {
            const angle = TWO_PI * i / 16 + session.age * 0.16;
            spawnParticleSafe(player.dimension, WHITE_SMOKE, {
                x: origin.x + Math.cos(angle) * radius,
                y: origin.y + 0.45,
                z: origin.z + Math.sin(angle) * radius
            });
        }
        let drawn = 0;
        for (const { target } of session.targets.values()) {
            if (drawn++ >= GRAVITATION_CONFIG.maxVisualTargets) break;
            try {
                const loc = target.location;
                // Successive points travel from each victim toward the caster.
                for (let i = 0; i < 3; i++) {
                    const t = (session.age / 12 + i / 3) % 1;
                    spawnParticleSafe(player.dimension, WHITE_SMOKE, {
                        x: loc.x + (origin.x - loc.x) * t,
                        y: loc.y + 0.9 + (origin.y - loc.y) * t + Math.sin(t * Math.PI) * 0.3,
                        z: loc.z + (origin.z - loc.z) * t
                    });
                }
            } catch (e) {}
        }
    }

    function cast(player) {
        if (!valid(player) || activeCasting.has(player.id) || sessions.has(player.id)) return false;
        try {
            if ((player.getComponent("minecraft:health")?.currentValue ?? 0) <= 0 ||
                !targetSelector.hasCatalyst(player) || isFrozenEntity(player.id)) return false;
        } catch (e) { return false; }

        // Do not use getTargetsInRange: that also includes UNMARKED hostiles.
        const targets = targetSelector.getLivingCandidatesInRange(player, GRAVITATION_CONFIG.radius)
            .filter(target => eligible(player, target) && !targetOwners.has(target.id));
        if (!targets.length) {
            try { player.sendMessage(`§7[Gravitation Pull] Tidak ada target bermark yang dapat ditarik dalam radius ${GRAVITATION_CONFIG.radius} blok.`); } catch (e) {}
            return false;
        }
        if (!manaPool.spend(player, GRAVITATION_CONFIG.manaCost)) {
            try { player.sendMessage(`§cNot enough Mana for Gravitation Pull! (Requires ${GRAVITATION_CONFIG.manaCost} Mana)`); } catch (e) {}
            playLoudSound(player, "note.bass", player.location, 0.5, 1);
            return false;
        }

        const { dimension, location } = player;
        const session = {
            playerId: player.id, dimensionId: dimension.id, age: 0,
            targets: new Map(targets.map(target => [target.id, { target, arrived: false }]))
        };
        sessions.set(player.id, session);
        for (const target of targets) targetOwners.set(target.id, player.id);
        activeCasting.add(player.id);
        try { dimension.playSound("beacon.activate", location, { pitch: 0.65, volume: 0.65 }); } catch {}
        try { dimension.playSound("mob.breeze.inhale", location, { pitch: 0.78, volume: 1 }); } catch {}
        particles(session, player);
        return true;
    }

    function update(players) {
        if (!sessions.size) return;
        const online = new Map(players.map(player => [player.id, player]));
        for (const [playerId, session] of sessions) {
            const player = online.get(playerId);
            let usable = false;
            try {
                usable = valid(player) && player.dimension.id === session.dimensionId &&
                    (player.getComponent("minecraft:health")?.currentValue ?? 0) > 0 &&
                    targetSelector.hasCatalyst(player) && !isFrozenEntity(playerId);
            } catch (e) {}
            if (!usable || session.age >= GRAVITATION_CONFIG.durationTicks) {
                cancel(playerId);
                continue;
            }
            session.age++;
            for (const [targetId, entry] of session.targets) {
                if (!eligible(player, entry.target)) {
                    releaseTarget(session, targetId);
                    continue;
                }
                // Once caught, let the victim move/fight normally. Never hold it
                // immobilized or erase subsequent melee knockback from the user.
                if (entry.arrived) continue;
                try {
                    const motion = calculatePullImpulse(player.location, entry.target.location,
                        entry.target.getVelocity(), entry.target.isOnGround);
                    entry.target.applyImpulse(motion.impulse);
                    entry.arrived = motion.arrived;
                } catch (e) {
                    // Unloaded/immovable targets must not prevent other pulls.
                    releaseTarget(session, targetId);
                }
            }
            if (!session.targets.size) { cancel(playerId); continue; }
            if (session.age % GRAVITATION_CONFIG.particleIntervalTicks === 0) particles(session, player);
        }
    }

    function forgetEntity(entityId) {
        const ownerId = targetOwners.get(entityId);
        const session = sessions.get(ownerId);
        if (session) {
            releaseTarget(session, entityId);
            if (!session.targets.size) cancel(ownerId);
        }
    }

    return {
        cast, update, cancel, forgetEntity,
        isPullingTarget: (playerId, targetId) => targetOwners.get(targetId) === playerId
    };
}
