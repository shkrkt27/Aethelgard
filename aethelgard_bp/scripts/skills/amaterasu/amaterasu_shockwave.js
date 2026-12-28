// A short visual pressure wave from the caster. No entity queries, damage,
// permanent circle, background timer, or dependency on victims is involved.
export const AMATERASU_SHOCKWAVE = Object.freeze({
    durationTicks: 8,
    frameTicks: 2,
    minRadius: 2,
    maxRadius: 70,
    frontPoints: 36,
    wakePoints: 12,
    bandPoints: 12
});

const TWO_PI = Math.PI * 2;
const LOBE_COS = Math.cos(Math.PI / 6);
const LOBE_SIN = Math.sin(Math.PI / 6);
const LOBE_SIGNS = Object.freeze([-1, 1]);

export function createAmaterasuShockwave({ spawnParticleSafe, MolangVariableMap }) {
    return function render(dimension, origin, age) {
        const cfg = AMATERASU_SHOCKWAVE;
        if (!Number.isInteger(age) || age < 0 || age > cfg.durationTicks || age % cfg.frameTicks !== 0) return;
        const progress = age / cfg.durationTicks;
        const radius = cfg.minRadius + (cfg.maxRadius - cfg.minRadius) * progress;
        const phase = age * 0.075;
        let ashVars;

        function emit(id, direction, distance, ash = false) {
            try {
                let variables;
                if (ash) {
                    variables = ashVars ??= new MolangVariableMap();
                    variables.setFloat("variable.amaterasu_wave_x", direction.x);
                    variables.setFloat("variable.amaterasu_wave_y", direction.y);
                    variables.setFloat("variable.amaterasu_wave_z", direction.z);
                }
                spawnParticleSafe(
                    dimension,
                    id,
                    {
                        x: origin.x + direction.x * distance,
                        y: origin.y + direction.y * distance,
                        z: origin.z + direction.z * distance
                    },
                    variables
                );
            } catch (e) {
                /* An unavailable point cannot stop the wave or cast. */
            }
        }
        function direction(angle, latitude) {
            const cosLat = Math.cos(latitude);
            return { x: Math.cos(angle) * cosLat, y: Math.sin(latitude), z: Math.sin(angle) * cosLat };
        }
        const blue = "minecraft:blue_flame_particle";
        // A lighter, corrugated leading front still covers the full 360 degrees.
        for (let i = 0; i < cfg.frontPoints; i++) {
            const angle = (i * TWO_PI) / cfg.frontPoints + phase;
            const normal = direction(angle, Math.sin(angle * 3 + phase) * 0.045);
            emit(blue, normal, radius);
            if (i % 3 === 0) emit("aethelgard:amaterasu_shockwave_ash", normal, radius, true);
        }
        // A counter-rotating inner wake gives the expanding front thickness.
        for (let i = 0; i < cfg.wakePoints; i++) {
            const angle = (i * TWO_PI) / cfg.wakePoints - phase;
            emit(blue, direction(angle, Math.sin(angle * 4 - phase) * 0.025), radius * 0.9);
        }
        // Upper/lower lobes keep the pressure wave visible while airborne.
        for (const sign of LOBE_SIGNS) {
            const yComp = sign * LOBE_SIN;
            for (let i = 0; i < cfg.bandPoints; i++) {
                const angle = (i * TWO_PI) / cfg.bandPoints + phase * sign;
                emit(blue, { x: Math.cos(angle) * LOBE_COS, y: yComp, z: Math.sin(angle) * LOBE_COS }, radius);
            }
        }
    };
}
