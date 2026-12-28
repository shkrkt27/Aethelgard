import { playSoundAt } from "../../core/spell_audio.js";
import { FEIXIAO_GUNBLADES } from "./feixiao_combat_math.js";

const TAP_WINDOW = 6; // 0.30 s at 20 ticks/s
const COOLDOWN = 10; // 0.5 s at 20 ticks/s
const DISTANCE = 5;
const states = new Map();

export function resetFeixiaoDash(id, forgetCooldown = false) {
    const state = states.get(id);
    if (!state) return;
    if (forgetCooldown) states.delete(id);
    else state.tap = null; // Switching slots must not bypass the cooldown.
}

function axis(value) {
    return Math.abs(value) > 0.18 ? Math.sign(value) : 0;
}

function dash(player, left, forward) {
    const yaw = (player.getRotation().y * Math.PI) / 180;
    const direction = {
        x: left * Math.cos(yaw) - forward * Math.sin(yaw),
        y: 0,
        z: left * Math.sin(yaw) + forward * Math.cos(yaw)
    };
    const { dimension, location: origin } = player;
    const destination = {
        x: origin.x + direction.x * DISTANCE,
        y: origin.y,
        z: origin.z + direction.z * DISTANCE
    };
    // Check the path at foot and crouched head height, then let the engine
    // check the full player collision box at the destination.
    for (const height of [0.15, 1.35]) {
        if (
            dimension.getBlockFromRay({ ...origin, y: origin.y + height }, direction, {
                maxDistance: DISTANCE,
                includeLiquidBlocks: false,
                includePassableBlocks: false
            })
        )
            return false;
    }
    try {
        dimension.spawnParticle("aethelgard:feixiao_dash_glitch", origin);
    } catch {
        /* A missing client effect should not prevent movement. */
    }
    if (!player.tryTeleport(destination, { checkForBlocks: true, keepVelocity: false })) return false;
    playSoundAt(dimension, "aethelgard.feixiao.dash", origin, { maxDistance: 24, fullVolumeDistance: DISTANCE });
    return true;
}

export function updateFeixiaoDash(player, mainhand, tick, blocked) {
    const id = player.id;
    let state = states.get(id);
    if (mainhand?.typeId !== FEIXIAO_GUNBLADES) {
        if (state && tick >= state.readyAt) states.delete(id);
        else if (state) state.tap = null;
        return;
    }
    if (!state) {
        state = { x: 0, y: 0, tap: null, readyAt: 0 };
        states.set(id, state);
    }
    try {
        // Bedrock reports +X for left and +Y for forward. Track rising edges
        // even while standing so a held key never becomes a tap on crouch.
        const input = player.inputInfo.getMovementVector();
        const x = axis(input.x),
            y = axis(input.y);
        const left = x !== state.x ? x : 0;
        const forward = y !== state.y ? y : 0;
        state.x = x;
        state.y = y;
        if (blocked || !player.isSneaking || (left && forward)) {
            state.tap = null;
            return;
        }
        if (!left && !forward) return;
        const last = state.tap;
        if (!last || last.left !== left || last.forward !== forward || tick - last.tick > TAP_WINDOW) {
            state.tap = { left, forward, tick };
            return;
        }
        state.tap = null;
        if (tick >= state.readyAt && dash(player, left, forward)) state.readyAt = tick + COOLDOWN;
    } catch {
        // A player or chunk can become unavailable between input and teleport.
        state.tap = null;
    }
}
