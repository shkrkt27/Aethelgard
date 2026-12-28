import { MolangVariableMap } from "@minecraft/server";

export const SOLAR_BEAM_START = 2;
export const SOLAR_BEAM_WIDTH_SCALE = 1.6;

const RIBBON = "aethelgard:solar_beam_ribbon";
const FLARE = "aethelgard:solar_beam_flare";
const SEGMENT_LENGTH = 12;
const GLOW_SPACING = 4;
const PULSE_SPACING = 28;
const PULSE_LENGTH = 8;
const PULSE_SPEED = 4.2;

function along(origin, direction, distance) {
    return {
        x: origin.x + direction.x * distance,
        y: origin.y + direction.y * distance,
        z: origin.z + direction.z * distance
    };
}

export function renderSolarBeam(dimension, origin, direction, end, elapsed, duration, spawnParticle) {
    if (!Number.isFinite(end) || end < SOLAR_BEAM_START) return;

    const fade = 0.22 + 0.78 * Math.min(1, Math.max(0, duration - elapsed) / 8);
    const opening = 1 + 0.34 * Math.max(0, 1 - elapsed / 7);
    const width = SOLAR_BEAM_WIDTH_SCALE * fade * opening;

    const ribbonVars = new MolangVariableMap();
    const flareVars = new MolangVariableMap();
    ribbonVars.setFloat("variable.solar_dir_x", direction.x);
    ribbonVars.setFloat("variable.solar_dir_y", direction.y);
    ribbonVars.setFloat("variable.solar_dir_z", direction.z);

    function ribbon(from, to, row, radius, alpha) {
        const center = (from + to) * 0.5;
        const variables = ribbonVars;
        variables.setFloat("variable.solar_half_length", (to - from) * 0.5);
        variables.setFloat("variable.solar_half_width", radius * width);
        variables.setFloat("variable.solar_row", row);
        variables.setFloat("variable.solar_phase", elapsed * 4.5 + center * 1.3);
        variables.setFloat("variable.solar_alpha", alpha * fade);
        spawnParticle(dimension, RIBBON, along(origin, direction, center), variables);
    }

    function flare(distance, column, radius, alpha, lifetime) {
        const variables = flareVars;
        variables.setFloat("variable.solar_column", column);
        variables.setFloat("variable.solar_radius", radius * width);
        variables.setFloat("variable.solar_alpha", alpha * fade);
        variables.setFloat("variable.solar_lifetime", lifetime);
        variables.setFloat("variable.solar_spin", elapsed * 11 + distance * 7);
        spawnParticle(dimension, FLARE, along(origin, direction, distance), variables);
    }

    if (elapsed % 4 === 0) {
        flare(SOLAR_BEAM_START, 1, 1.36, 0.82, 0.24);
    }
    if (end > SOLAR_BEAM_START && elapsed % 6 === 0) {
        flare(end, 1, 0.94, 0.72, 0.32);
    }

    // The ribbon segments meet at every joint and end at the native beam's last sample.
    for (let from = SOLAR_BEAM_START; from < end; from += SEGMENT_LENGTH) {
        const to = Math.min(from + SEGMENT_LENGTH, end);
        ribbon(from, to, 65, 1.48, 0.76);
        ribbon(from, to, 1, 0.57, 0.9);
    }
    const front = SOLAR_BEAM_START + ((elapsed * PULSE_SPEED) % PULSE_SPACING);
    for (let tip = front; tip < end + PULSE_LENGTH; tip += PULSE_SPACING) {
        const from = Math.max(SOLAR_BEAM_START, tip - PULSE_LENGTH);
        const to = Math.min(end, tip);
        if (to > from) ribbon(from, to, 129, 1.07, 0.84);
    }

    // Camera-facing glows show the shaft even when the beam points into the camera.
    for (let distance = SOLAR_BEAM_START; distance < end; distance += GLOW_SPACING) {
        const surge = 0.5 + 0.5 * Math.sin(((distance - elapsed * PULSE_SPEED) * Math.PI) / 14);
        flare(distance, 65, 1.38 + 0.27 * surge, 0.19 + 0.2 * surge, 0.145);
    }
    flare(end, 65, 1.12, 0.48, 0.145);
}
