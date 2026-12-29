import { EntityDamageCause, system, world } from "@minecraft/server";
import { activeCasting } from "../../core/active_casting.js";
import { SPELL_COST } from "../../core/mana.js";
import { notifyInsufficientMana, notifySkill, SKILL_NAMES } from "../../core/skill_notifications.js";
import { playSoundAt, playSoundFor } from "../../core/spell_audio.js";
import { showExplosionImpact } from "./explosion_impact.js";
import { createExplosionRitual } from "./explosion_ritual.js";

const RANGE = 300;
const RADIUS = 9.5; // Matches the ~18-19 block diameter blast crater produced by center + side blasts.
const CHUNK_RADIUS = 16;
const BLAST_GUARD_RADIUS = 24;
const EXPLOSION_DAMAGE = 150;
const DAMAGE = EXPLOSION_DAMAGE;
const DETONATION_TICK = 100;
const RECOVERY_TICK = 130;
const POSE_CONTROLLER = "controller.animation.aethelgard.explosion_pose";
const AREA_PREFIX = "aethelgard_explosion_";
const BLAST_POWER = 8;
const SIDE_BLASTS = [
    [3, 0],
    [-3, 0],
    [0, 3],
    [0, -3]
];
const BLAST_DAMAGE_CAUSES = new Set(
    [EntityDamageCause.blockExplosion, EntityDamageCause.entityExplosion, EntityDamageCause.lightning].filter(Boolean)
);
const CHANTS = [
    ["Darkness blacker than black and darker than dark...", "Awaken and bring forth ruin!"],
    ["Crimson-black blaze, king of myriad worlds...", "Burn everything to ashes!"],
    ["Oh source of all destruction...", "Gather your power and obliterate my enemies!"],
    ["Heed my call, ultimate magic of destruction...", "Show them the true meaning of despair!"],
    ["By the power of the Crimson Demons...", "Let the heavens fall and the earth shatter!"],
    ["Crimson flames that burn the darkest night...", "Unleash your fury upon this cursed land!"],
    ["O majestic light of ultimate ruin...", "Hear my plea and manifest your true form!"],
    ["From the depths of the abyss, I summon the crimson star...", "Descend and eradicate all that stands before me!"]
];

function offset(center, x, y, z) {
    return { x: center.x + x, y: center.y + y, z: center.z + z };
}

function playPose(player, pose) {
    try {
        if (!player.isValid) return;
        player.playAnimation("animation.aethelgard.explosion." + pose, {
            controller: POSE_CONTROLLER,
            stopExpression: "!q.is_alive || q.any_animation_finished",
            blendOutTime: 0.1
        });
    } catch {
        /* The ritual and detonation can run without a client pose. */
    }
}

export function createExplosion({ manaPool, spawnParticleSafe, getEntitiesSafe, isHelperEntity, buildUnitRing }) {
    const ritual = createExplosionRitual({ buildUnitRing, spawnParticleSafe });
    const casts = new Map();
    const recentBlasts = [];
    let activeBlast = null;
    let areaSequence = 0;

    function isOutsideCraterInBlastZone(loc, ground) {
        const dist = Math.hypot(loc.x - ground.x, loc.y - ground.y, loc.z - ground.z);
        return dist > RADIUS && dist <= BLAST_GUARD_RADIUS;
    }

    // Prevent vanilla createExplosion / lightning fallout from damaging entities outside the crater radius.
    world.beforeEvents.entityHurt.subscribe(event => {
        if (event.cancel) return;
        const cause = event.damageSource?.cause;
        if (!BLAST_DAMAGE_CAUSES.has(cause)) return;
        const victim = event.hurtEntity;
        if (!victim?.isValid) return;
        let loc, dimId;
        try {
            loc = victim.location;
            dimId = victim.dimension?.id;
        } catch {
            return;
        }
        if (!loc || !dimId) return;

        if (activeBlast && activeBlast.dimension.id === dimId && isOutsideCraterInBlastZone(loc, activeBlast.ground)) {
            event.cancel = true;
            return;
        }
        const now = system.currentTick;
        for (let i = recentBlasts.length - 1; i >= 0; i--) {
            const blast = recentBlasts[i];
            if (now > blast.expiresTick) {
                recentBlasts.splice(i, 1);
                continue;
            }
            if (blast.dimensionId === dimId && isOutsideCraterInBlastZone(loc, blast.ground)) {
                event.cancel = true;
                return;
            }
        }
    });

    function recordBlastWindow(cast) {
        recentBlasts.push({
            dimensionId: cast.dimension.id,
            ground: cast.ground,
            expiresTick: system.currentTick + 2
        });
    }

    function releaseArea(identifier) {
        try {
            const manager = world.tickingAreaManager;
            if (manager.hasTickingArea(identifier)) manager.removeTickingArea(identifier);
        } catch {
            /* The pending area may already be gone. */
        }
    }

    function retainChunks(cast) {
        const { center, dimension, areaId, playerId } = cast;
        const bounds = {
            dimension,
            from: offset(center, -CHUNK_RADIUS, 0, -CHUNK_RADIUS),
            to: offset(center, CHUNK_RADIUS, 0, CHUNK_RADIUS)
        };
        try {
            const manager = world.tickingAreaManager;
            if (!manager.hasCapacity(bounds)) return;
            manager
                .createTickingArea(areaId, bounds)
                .then(() => {
                    if (casts.get(playerId) !== cast) releaseArea(areaId);
                })
                .catch(() => {
                    /* The spell can still resolve in loaded chunks. */
                });
        } catch {
            /* The world may be at its transient-area limit. */
        }
    }

    function cleanOrphans() {
        try {
            for (const area of world.tickingAreaManager.getAllTickingAreas()) {
                if (area.identifier.startsWith(AREA_PREFIX)) releaseArea(area.identifier);
            }
        } catch {
            /* The transient-area manager is still starting. */
        }
    }

    function cancel(playerId) {
        const cast = casts.get(playerId);
        if (!cast) return;
        casts.delete(playerId);
        activeCasting.delete(playerId);
        if (system.currentTick - cast.started < RECOVERY_TICK) playPose(cast.player, "cancel");
        releaseArea(cast.areaId);
    }

    function targets(cast) {
        return getEntitiesSafe(cast.dimension, cast.ground, RADIUS).filter(
            entity =>
                entity.id !== cast.playerId &&
                entity.typeId !== "minecraft:item" &&
                entity.typeId !== "minecraft:xp_orb" &&
                !isHelperEntity(entity)
        );
    }

    function start(player) {
        const playerId = player.id;
        if (!player.isValid || activeCasting.has(playerId) || casts.has(playerId)) return false;
        if (manaPool.get(player) < SPELL_COST.explosion) {
            notifyInsufficientMana(player, SKILL_NAMES.explosion, SPELL_COST.explosion);
            playSoundFor(player, "note.bass", { pitch: 0.5 });
            return false;
        }

        let block;
        try {
            block = player.getBlockFromViewDirection({ maxDistance: RANGE })?.block.location;
        } catch {
            /* The target chunk may have unloaded. */
        }
        if (!block) {
            notifySkill(player, SKILL_NAMES.explosion, `Aim at a visible surface within ${RANGE} blocks.`);
            return false;
        }
        const dimension = player.dimension;
        const ground = offset(block, 0.5, 0, 0.5);
        const center = offset(ground, 0, 1.1, 0);
        center.y = Math.min(center.y, dimension.heightRange.max - 0.05);
        if (!manaPool.spend(player, SPELL_COST.explosion)) return false;

        const areaId = AREA_PREFIX + system.currentTick.toString(36) + "_" + (++areaSequence).toString(36);
        const cast = {
            player,
            playerId,
            dimension,
            center,
            ground,
            areaId,
            started: system.currentTick,
            circles: ritual.createCircles(),
            chant: CHANTS[Math.floor(Math.random() * CHANTS.length)]
        };
        casts.set(playerId, cast);
        activeCasting.add(playerId);
        retainChunks(cast);
        playPose(player, "cast");
        return true;
    }

    function charge(cast, tick) {
        const { player, center, dimension } = cast;
        const refresh = tick === 1 || tick % 10 === 0;
        for (const entity of targets(cast)) {
            try {
                entity.teleport(entity.location, { dimension });
                if (refresh) entity.addEffect("slowness", 40, { amplifier: 255, showParticles: false });
            } catch {
                /* The target may leave between the query and the effect. */
            }
        }

        if (tick === 20 || tick === 50) {
            const line = cast.chant[tick === 20 ? 0 : 1];
            notifySkill(player, SKILL_NAMES.explosion, line);
        }
        if (tick === 80) {
            notifySkill(player, SKILL_NAMES.explosion, "§lEXPLOSION!!!");
            playSoundAt(dimension, "aethelgard.explosion_voice", player.location, { maxDistance: 48 });
        }
        if (tick % 5 === 0) {
            const { min, max } = dimension.heightRange;
            const bottom = Math.max(-90, Math.ceil((min - center.y) / 3) * 3);
            for (let y = bottom; y <= 120 && center.y + y < max; y += 3) {
                spawnParticleSafe(dimension, "aethelgard:explosion_beam", offset(center, 0, y, 0));
            }
        }
        if (tick >= 20 && tick % 4 === 0) {
            if (tick % 8 === 0) {
                playSoundAt(dimension, "random.orb", center, { pitch: 1.5 + Math.random() * 0.5, maxDistance: 26 });
            } else {
                playSoundAt(dimension, "block.amethyst_block.chime", center, {
                    pitch: 1 + Math.random(),
                    maxDistance: 26
                });
            }
        }
        ritual.paint(dimension, center, player.location, cast.circles, tick);
    }

    function terrainBlast(cast, at) {
        recordBlastWindow(cast);
        const previous = activeBlast;
        activeBlast = cast;
        try {
            try {
                cast.dimension.createExplosion(at, BLAST_POWER, {
                    causesFire: true,
                    breaksBlocks: true,
                    allowUnderwater: false,
                    source: cast.player
                });
            } catch {
                /* Other blast points can still resolve. */
            }
            try {
                cast.dimension.spawnEntity("minecraft:lightning_bolt", at);
            } catch {
                /* Keep the terrain blast if lightning is unavailable. */
            }
        } finally {
            activeBlast = previous;
        }
    }

    function shakeNearby(cast) {
        const { dimension, center, player } = cast;
        const radius = 80;
        let shookCaster = false;
        try {
            for (const listener of dimension.getPlayers({ location: center, maxDistance: radius })) {
                try {
                    const { x, y, z } = listener.location;
                    const distance = Math.hypot(x - center.x, y - center.y, z - center.z);
                    const strength = 0.15 + 0.61 * Math.max(0, 1 - distance / radius);
                    listener.runCommand(`camerashake add @s ${strength.toFixed(2)} 0.75 positional`);
                    if (listener.id === cast.playerId) shookCaster = true;
                } catch {
                    /* Camera feedback is optional. */
                }
            }
        } catch {
            /* The cast can still resolve without nearby listeners. */
        }
        if (!shookCaster) {
            try {
                player.runCommand("camerashake add @s 0.17 0.35 positional");
            } catch {
                /* The caster may be leaving. */
            }
        }
    }

    function detonate(cast) {
        showExplosionImpact(cast.dimension, cast.center, spawnParticleSafe);
        shakeNearby(cast);
        for (const entity of targets(cast)) {
            try {
                entity.applyDamage(DAMAGE, { cause: "magic", damagingEntity: cast.player });
            } catch {
                /* Other targets can still take damage. */
            }
        }
        terrainBlast(cast, cast.center);
    }

    function aftershock(cast, tick) {
        if (tick === 4) {
            for (const [x, z] of SIDE_BLASTS) terrainBlast(cast, offset(cast.center, x, 0, z));
        } else if (tick === 8) {
            recordBlastWindow(cast);
            const previous = activeBlast;
            activeBlast = cast;
            try {
                for (const [x, z] of [
                    [4, -4],
                    [-4, 4]
                ]) {
                    try {
                        cast.dimension.spawnEntity("minecraft:lightning_bolt", offset(cast.center, x, 0, z));
                    } catch {
                        /* The blast can still resolve without lightning. */
                    }
                }
            } finally {
                activeBlast = previous;
            }
        } else if (tick === 20) {
            try {
                for (const item of cast.dimension.getEntities({
                    type: "minecraft:item",
                    location: cast.center,
                    maxDistance: 15
                })) {
                    try {
                        item.remove();
                    } catch {
                        /* The drop may already be gone. */
                    }
                }
            } catch {
                /* Unloaded drops are left alone. */
            }
        }
    }

    function update() {
        if (recentBlasts.length) {
            const now = system.currentTick;
            for (let i = recentBlasts.length - 1; i >= 0; i--) {
                if (now > recentBlasts[i].expiresTick) recentBlasts.splice(i, 1);
            }
        }
        if (!casts.size) return;
        for (const [id, cast] of casts) {
            const elapsed = system.currentTick - cast.started;
            try {
                const { player, dimension } = cast;
                if (
                    !player.isValid ||
                    player.dimension.id !== dimension.id ||
                    (player.getComponent("minecraft:health")?.currentValue ?? 0) <= 0 ||
                    elapsed >= RECOVERY_TICK
                ) {
                    cancel(id);
                } else if (elapsed === DETONATION_TICK) {
                    detonate(cast);
                } else if (elapsed > DETONATION_TICK) {
                    aftershock(cast, elapsed - DETONATION_TICK);
                } else if (elapsed > 0) {
                    charge(cast, elapsed);
                }
            } catch {
                cancel(id);
            }
        }
    }

    return { start, update, cancel, cleanOrphans };
}
