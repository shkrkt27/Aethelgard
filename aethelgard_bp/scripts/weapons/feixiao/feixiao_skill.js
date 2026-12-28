import { notifySkill } from "../../core/skill_notifications.js";

export function facing(player) {
    const yaw = (player.getRotation().y * Math.PI) / 180;
    return { x: -Math.sin(yaw), y: 0, z: Math.cos(yaw) };
}

export function lane(from, to) {
    const dx = to.x - from.x,
        dz = to.z - from.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.01) return undefined;
    return { distance, x: dx / distance, y: 0, z: dz / distance };
}

export function clearPath(dim, from, line, distance) {
    for (const height of [0.18, 1.42]) {
        if (
            dim.getBlockFromRay({ ...from, y: from.y + height }, line, {
                maxDistance: distance,
                includeLiquidBlocks: false,
                includePassableBlocks: false
            })
        )
            return false;
    }
    return true;
}

export function alive(entity) {
    try {
        return entity.getComponent("minecraft:health")?.currentValue > 0;
    } catch {
        return false;
    }
}

export function isTempestEnemy(player, target, eligible) {
    return (
        !!target &&
        target.id !== player.id &&
        alive(target) &&
        eligible(player, target) &&
        target.dimension.id === player.dimension.id &&
        target.getComponent("minecraft:tameable")?.tamedToPlayerId !== player.id
    );
}

function usableTarget(player, target, eligible, range) {
    if (!isTempestEnemy(player, target, eligible)) return false;
    const line = lane(player.location, target.location);
    return (
        line &&
        line.distance <= range &&
        Math.abs(target.location.y - player.location.y) <= 2 &&
        clearPath(player.dimension, player.location, line, line.distance)
    );
}

function inView(player, range, accept) {
    const hits = player.getEntitiesFromViewDirection({
        maxDistance: range,
        includePassableBlocks: false,
        ignoreBlockCollision: false
    });
    return hits.sort((a, b) => a.distance - b.distance).find(({ entity }) => accept(entity))?.entity;
}

// Each skill owns its own cooldowns. Only the casting lock and the target
// checks are shared, so one click can never trigger two attacks.
export function createTempestSkill(
    runtime,
    config,
    { prepare, advance = undefined, interrupt = undefined, label = undefined, requiresTarget = true }
) {
    const { activeCasting, holding, eligible, blocked, effects } = runtime;
    const casts = new Map();
    const cooldowns = new Map();

    function cancel(id) {
        const s = casts.get(id);
        if (!s) return;
        casts.delete(id);
        activeCasting.delete(id);
        try {
            interrupt?.(s);
        } finally {
            effects.end(s);
        }
    }

    function remaining(id, now) {
        return Math.max(0, (cooldowns.get(id) ?? 0) - now);
    }

    // Aiming at a foe still selects the attack if its cooldown or the terrain
    // prevents a cast. A failed attack must never spend Heaven Binds.
    function aimedEnemy(player, clicked) {
        const enemy = target => isTempestEnemy(player, target, eligible);
        if (clicked) return enemy(clicked) ? clicked : undefined;
        return inView(player, config.range, enemy);
    }

    function cast(player, now, clicked) {
        const id = player.id;
        if (activeCasting.has(id) || remaining(id, now) || blocked(id) || !holding(player) || !alive(player))
            return false;
        const s = { player, id, dimension: player.dimension.id, start: now };
        if (requiresTarget) {
            const usable = target => usableTarget(player, target, eligible, config.range);
            const target = clicked ?? inView(player, config.range, usable);
            if (!target || (clicked && !usable(clicked))) {
                notifySkill(player, config.name, "Aim at a target within " + config.range + " blocks.");
                return false;
            }
            s.target = target;
            s.point = { ...target.location };
            s.line = lane(player.location, s.point);
        }
        if (!prepare(s)) return false;
        casts.set(id, s);
        activeCasting.add(id);
        cooldowns.set(id, now + config.cooldown);
        effects.start(s);
        return true;
    }

    function step(s, age) {
        const { player, target } = s;
        if (
            age >= config.end ||
            !alive(player) ||
            !holding(player) ||
            player.dimension.id !== s.dimension ||
            blocked(s.id)
        )
            return cancel(s.id);
        if (!s.finished) {
            if (requiresTarget && !s.defeated) {
                if (!alive(target) || !eligible(player, target) || target.dimension.id !== s.dimension)
                    return cancel(s.id);
                s.point = { ...target.location };
            }
            if (!advance(s, age)) return cancel(s.id);
        }
        effects.frame(s, age);
    }

    function update(now) {
        if (!casts.size && !cooldowns.size) return;
        for (const [id, ready] of cooldowns) if (now >= ready) cooldowns.delete(id);
        for (const s of casts.values()) {
            try {
                step(s, now - s.start);
            } catch {
                cancel(s.id);
            }
        }
    }

    function hud(id, now) {
        const cast = casts.get(id);
        if (cast) return label ? label(now - cast.start) : "§b" + config.name;
        const ticks = remaining(id, now);
        return ticks ? "§7" + config.name + " " + (ticks / 20).toFixed(1) + "s" : "§b" + config.name + " §aReady";
    }
    return {
        cast,
        update,
        cancel,
        hud,
        aimedEnemy,
        resetCooldown: id => cooldowns.delete(id),
        isActive: id => casts.has(id)
    };
}
