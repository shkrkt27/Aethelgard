import { GRAVITATION_VISUAL_ID } from "../../core/helper_entities.js";
import { MolangVariableMap } from "@minecraft/server";
import { playSoundAt } from "../../core/spell_audio.js";

const GRAVITATION_VFX_CONFIG = Object.freeze({
    ignitionTick: 5,
    snapTick: 20,
    endTick: 28,
    coreHeight: 0.92,
    dome: Object.freeze({
        radiusFactor: 0.6,
        heightRatio: 0.52,
        collapseExponent: 2.6,
        pulseTicks: 3,
        floorClearance: 0.18
    }),
    streakCount: 16,
    targetStreakCount: 4,
    color: Object.freeze({
        ice: 0xe8f4ff,
        violet: 0xa88bff,
        indigo: 0x5b35a8,
        dust: 0xaebaca,
        gravel: 0xa498b3
    })
});

const EFFECT = {
    streak: "aethelgard:gravity_vacuum_streak",
    domeProfile: "aethelgard:gravity_dome_profile",
    domeBand: "aethelgard:gravity_dome_band",
    domeRipple: "aethelgard:gravity_dome_ripple",
    compression: "aethelgard:gravity_compression_ring",
    arc: "aethelgard:gravity_ground_arc",
    dust: "aethelgard:gravity_dust",
    pebble: "aethelgard:gravity_pebble",
    flash: "aethelgard:gravity_snap_flash",
    ember: "aethelgard:gravity_residual_ember"
};
const SOUND = {
    ignition: "aethelgard.gravitation_pull.ignition",
    vortex: "aethelgard.gravitation_pull.vortex",
    snap: "aethelgard.gravitation_pull.snap"
};
const UP = { x: 0, y: 1, z: 0 };
const DOWN = { x: 0, y: -1, z: 0 };
const NO_GROUND = -8;
const TAU = 2 * Math.PI;
const DOME_BANDS = [
    [0.12, 0.83],
    [0.46, 0.67],
    [0.78, 0.49]
].map(([height, strength]) => ({
    height,
    width: Math.sqrt(1 - height ** 2),
    aspect: 1,
    strength
}));

function unit(x, y, z) {
    const length = Math.hypot(x, y, z) || 1;
    return { x: x / length, y: y / length, z: z / length };
}

function floorAt(dimension, position) {
    try {
        const hit = dimension.getBlockFromRay({ ...position, y: position.y + 1.25 }, DOWN, {
            maxDistance: 6.25,
            includePassableBlocks: false,
            includeLiquidBlocks: false
        });
        if (hit) return hit.block.location.y + hit.faceLocation.y + 0.06;
    } catch {
        /* A ray at the edge of a loaded chunk can fail. */
    }
    return undefined;
}

export function createGravitationVisual(dimension, radius, spawnParticle) {
    const config = GRAVITATION_VFX_CONFIG;
    const { color, dome } = config;
    let motionVars, domeVars;
    let actor;

    function clear() {
        const entity = actor;
        actor = undefined;
        if (!entity) return;
        try {
            entity.remove();
        } catch {
            try {
                entity.triggerEvent("aethelgard:despawn");
            } catch {
                /* Server timer is the final cleanup. */
            }
        }
    }

    function domePose(age, floorOffset) {
        const phase = Math.max(0, Math.min(1, (age - config.ignitionTick) / (config.snapTick - config.ignitionTick)));
        const base = Math.max(dome.floorClearance, floorOffset === NO_GROUND ? 0 : floorOffset);
        return {
            size: Math.max(0.04, radius * dome.radiusFactor * (1 - phase ** dome.collapseExponent)),
            offset: base + (config.coreHeight - base) * phase ** 2
        };
    }

    function syncActor(origin, age, floorOffset) {
        try {
            if (age === 0 || (age === 2 && !actor)) {
                actor = dimension.spawnEntity(GRAVITATION_VISUAL_ID, origin);
                actor.setProperty("aethelgard:gravity_radius", radius);
                actor.setProperty("aethelgard:gravity_core_height", config.coreHeight);
                actor.setProperty("aethelgard:gravity_dome_ratio", dome.heightRatio);
                actor.setProperty("aethelgard:gravity_ignition_tick", config.ignitionTick);
                actor.setProperty("aethelgard:gravity_snap_tick", config.snapTick);
                actor.setProperty("aethelgard:gravity_end_tick", config.endTick);
            }
            if (!actor) return;
            actor.teleport(origin, { dimension, keepVelocity: false });
            // Entity properties apply on the next server tick.
            const nextAge = age + 1;
            actor.setProperty("aethelgard:gravity_age", nextAge);
            actor.setProperty("aethelgard:gravity_ground_offset", floorOffset);
            if (nextAge >= config.ignitionTick && nextAge < config.snapTick) {
                const pose = domePose(nextAge, floorOffset);
                actor.setProperty("aethelgard:gravity_dome_size", pose.size);
                actor.setProperty("aethelgard:gravity_dome_offset", pose.offset);
            }
        } catch {
            clear();
        }
    }

    function playPhaseSound(core, age) {
        let sound;
        if (age === 0) sound = SOUND.ignition;
        else if (age === config.ignitionTick) sound = SOUND.vortex;
        else if (age === config.snapTick) sound = SOUND.snap;
        if (!sound) return;
        playSoundAt(dimension, sound, core, { fullVolumeDistance: 5, maxDistance: 30 });
    }

    function emit(id, position, direction, speed, size, strength, tint, angle = 0) {
        const v = (motionVars ??= new MolangVariableMap());
        v.setFloat("variable.gravity_x", direction.x);
        v.setFloat("variable.gravity_y", direction.y);
        v.setFloat("variable.gravity_z", direction.z);
        v.setFloat("variable.gravity_speed", speed);
        v.setFloat("variable.gravity_size", size);
        v.setFloat("variable.gravity_strength", strength);
        v.setFloat("variable.gravity_angle", angle);
        v.setFloat("variable.gravity_r", (tint >>> 16) / 255);
        v.setFloat("variable.gravity_g", ((tint >>> 8) & 255) / 255);
        v.setFloat("variable.gravity_b", (tint & 255) / 255);
        spawnParticle(dimension, id, position, v);
    }

    function groundWake(origin, age, ringRadius, count, debris) {
        for (let i = 0; i < count; i++) {
            const angle = (TAU * i) / count - 0.24 * age;
            const x = Math.cos(angle);
            const z = Math.sin(angle);
            const position = { x: origin.x + x * ringRadius, y: origin.y, z: origin.z + z * ringRadius };
            const ground = floorAt(dimension, position);
            if (ground === undefined) continue;
            position.y = ground;
            if (!debris) {
                emit(
                    EFFECT.arc,
                    position,
                    UP,
                    0,
                    age < config.ignitionTick ? 1 : 0.76,
                    age < config.ignitionTick ? 0.72 : 0.52,
                    color.ice,
                    (angle * 180) / Math.PI
                );
                continue;
            }
            const direction = unit(-x - 0.22 * z, 0.34, -z + 0.22 * x);
            emit(EFFECT.dust, position, direction, 7.5, 1.13, 0.42, color.dust);
            if (i < 3) emit(EFFECT.pebble, position, direction, 8.5, 0.88, 0.76, color.gravel);
        }
    }

    function streak(from, core, colorValue, scale, alpha) {
        const dx = core.x - from.x,
            dy = core.y - from.y,
            dz = core.z - from.z;
        const distance = Math.hypot(dx, dy, dz);
        if (distance < 1.15) return;
        // Travel almost to the core during the 0.2-second particle lifetime.
        emit(EFFECT.streak, from, unit(dx, dy, dz), distance * 4.7, scale, alpha, colorValue);
    }

    function emitDome(origin, age, floorOffset) {
        // Refresh at the caster while the texture interpolates the collapse between pulses.
        const ticks = Math.min(dome.pulseTicks, config.snapTick - age);
        const seconds = ticks / 20;
        const start = domePose(age, floorOffset);
        const end = domePose(age + ticks, floorOffset);

        function layer(effect, { height, width, aspect, strength, x = 0, z = 0 }) {
            const rise = height * dome.heightRatio;
            const startY = start.offset + start.size * rise;
            const endY = end.offset + end.size * rise;
            const delta = end.size - start.size;
            const displacement = { x: x * delta, y: endY - startY, z: z * delta };
            const direction = unit(displacement.x, displacement.y, displacement.z);
            const variables = (domeVars ??= new MolangVariableMap());
            variables.setFloat("variable.gravity_dome_size", start.size * width);
            variables.setFloat("variable.gravity_dome_delta", delta * width);
            variables.setFloat("variable.gravity_dome_aspect", aspect);
            variables.setFloat("variable.gravity_dome_dx", direction.x);
            variables.setFloat("variable.gravity_dome_dy", direction.y);
            variables.setFloat("variable.gravity_dome_dz", direction.z);
            variables.setFloat(
                "variable.gravity_dome_speed",
                Math.hypot(displacement.x, displacement.y, displacement.z) / seconds
            );
            variables.setFloat("variable.gravity_dome_seconds", seconds);
            variables.setFloat("variable.gravity_dome_strength", strength);
            spawnParticle(
                dimension,
                effect,
                {
                    x: origin.x + x * start.size,
                    y: origin.y + startY,
                    z: origin.z + z * start.size
                },
                variables
            );
        }

        layer(EFFECT.domeProfile, { height: 0.5, width: 1, aspect: dome.heightRatio * 0.5, strength: 0.96 });
        // Horizontal bands trace the same ellipsoid and remain visible from inside the dome.
        for (const band of DOME_BANDS) layer(EFFECT.domeBand, band);
        // Lit sections on the far wall read from inside, where rim bands can be edge-on.
        for (let i = 0; i < 8; i++) {
            const angle = (TAU * i) / 8 + age * 0.08;
            const height = i % 2 === 0 ? 0.34 : 0.56;
            const distance = Math.sqrt(1 - height ** 2);
            layer(EFFECT.domeRipple, {
                height,
                width: 0.22,
                aspect: 0.14,
                strength: 0.92,
                x: distance * Math.cos(angle),
                z: distance * Math.sin(angle)
            });
        }
    }

    function vortex(origin, core, age, targets) {
        const localTick = age - config.ignitionTick;
        const phase = localTick / (config.snapTick - config.ignitionTick);
        const envelope = radius * (1 - 0.88 * phase ** 2.45);
        if (localTick % 2 === 0) {
            for (let i = 0; i < config.streakCount; i++) {
                const angle = (TAU * i) / config.streakCount + age * 0.19;
                const distance = envelope * (i % 2 === 0 ? 0.98 : 0.7);
                const from = {
                    x: core.x + Math.cos(angle) * distance,
                    y: core.y + 0.18 + 0.68 * Math.sin(angle * 3 - phase * 7),
                    z: core.z + Math.sin(angle) * distance
                };
                const tint = i % 5 === 0 ? color.indigo : i % 3 === 0 ? color.violet : color.ice;
                streak(from, core, tint, 1 + 0.25 * (1 - phase), 0.7);
            }
            let drawn = 0;
            for (const { target, arrived } of targets.values()) {
                if (arrived) continue;
                try {
                    const position = target.location;
                    streak({ ...position, y: position.y + 0.55 }, core, color.violet, 1.18, 0.88);
                } catch {
                    /* The target can unload between the pull and its trail. */
                }
                if (++drawn >= config.targetStreakCount) break;
            }
            groundWake(origin, age, Math.max(1.2, envelope * 0.58), 4, localTick % 4 === 0);
        }
        if (localTick === 1 || localTick === 5 || localTick === 9) {
            const fraction = 0.83 - 0.061 * localTick;
            const center = { ...core, y: origin.y + 0.4 + 0.035 * localTick };
            emit(EFFECT.compression, center, UP, 0, (radius * fraction) / 4, 0.74, color.ice);
        }
    }

    function snap(core, age) {
        if (age === config.snapTick) emit(EFFECT.flash, core, UP, 0, 1.28, 0.98, color.ice);
        if (age !== config.snapTick && age !== config.snapTick + 1) return;
        const count = age === config.snapTick ? 12 : 6;
        for (let i = 0; i < count; i++) {
            const angle = (TAU * i) / count + age * 0.12;
            const direction = unit(Math.cos(angle), 0.18 + (i % 3) * 0.21, Math.sin(angle));
            emit(
                EFFECT.ember,
                core,
                direction,
                2.1 + (i % 4),
                0.76 + (i % 3) * 0.17,
                i % 2 === 0 ? 0.94 : 0.77,
                i % 2 === 0 ? color.ice : color.violet
            );
        }
    }

    function update(origin, age, targets) {
        if (age >= config.endTick) {
            clear();
            return;
        }
        const core = { ...origin, y: origin.y + config.coreHeight };
        const ground = age < config.snapTick ? floorAt(dimension, origin) : undefined;
        const floorOffset = ground === undefined ? NO_GROUND : ground - origin.y;
        playPhaseSound(core, age);
        syncActor(origin, age, floorOffset);
        if (age >= config.snapTick) {
            snap(core, age);
        } else if (age >= config.ignitionTick) {
            if ((age - config.ignitionTick) % dome.pulseTicks === 0) emitDome(origin, age, floorOffset);
            vortex(origin, core, age, targets);
        } else if (age % 2 === 0) {
            const t = (age + 0.9) / config.ignitionTick;
            groundWake(origin, age, radius * (1 - (1 - t) ** 3), 8, false);
        }
    }

    return { update, clear };
}
