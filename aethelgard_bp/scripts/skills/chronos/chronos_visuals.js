// Dedicated 3D geometric renderer for Chronos Stasis: cast convergence,
// 32-block expansion/implosion waves, 12-hour horologium arena, victim halos,
// and crystalline release bursts.
const TWO_PI = Math.PI * 2;
const HALF_PI = Math.PI / 2;

const CHRONOS_VISUAL_CONFIG = Object.freeze({
    domainRadius: 32,
    waveDurationTicks: 8,
    waveFrameTicks: 2,
    waveFrontPoints: 36,
    waveWakePoints: 12,
    waveBandPoints: 12,
    perimeterPoints: 36,
    handStepBlocks: 2.4
});

const HEX_COS = new Float64Array(6);
const HEX_SIN = new Float64Array(6);
for (let i = 0; i < 6; i++) {
    const a = (i * TWO_PI) / 6;
    HEX_COS[i] = Math.cos(a);
    HEX_SIN[i] = Math.sin(a);
}

const PERIM_COS = new Float64Array(CHRONOS_VISUAL_CONFIG.perimeterPoints);
const PERIM_SIN = new Float64Array(CHRONOS_VISUAL_CONFIG.perimeterPoints);
for (let i = 0; i < CHRONOS_VISUAL_CONFIG.perimeterPoints; i++) {
    const a = (i * TWO_PI) / CHRONOS_VISUAL_CONFIG.perimeterPoints;
    PERIM_COS[i] = Math.cos(a);
    PERIM_SIN[i] = Math.sin(a);
}

const HOUR_OFFSET_X = new Float64Array(12);
const HOUR_OFFSET_Z = new Float64Array(12);
for (let hour = 0; hour < 12; hour++) {
    const hAngle = -HALF_PI + (hour * TWO_PI) / 12;
    HOUR_OFFSET_X[hour] = Math.cos(hAngle) * CHRONOS_VISUAL_CONFIG.domainRadius;
    HOUR_OFFSET_Z[hour] = Math.sin(hAngle) * CHRONOS_VISUAL_CONFIG.domainRadius;
}

const WAKE_COS_LAT = Math.cos(0.02);
const WAKE_SIN_LAT = Math.sin(0.02);
const BAND_COS_LAT = Math.cos(Math.PI / 7);
const BAND_SIN_LAT = Math.sin(Math.PI / 7);
const BAND_SIGNS = Object.freeze([-1, 1]);

function bodyBounds(entity) {
    const loc = entity.location;
    let width = 0.45,
        height = 0.9,
        center = { x: loc.x, y: loc.y + 0.9, z: loc.z };
    try {
        const bounds = entity.getAABB();
        if (bounds && bounds.extent && bounds.center) {
            width = Math.max(0.25, bounds.extent.x, bounds.extent.z);
            height = Math.max(0.3, bounds.extent.y);
            center = bounds.center;
        }
    } catch (e) {
        try {
            height = Math.max(0.3, (entity.getHeadLocation().y - loc.y) * 0.55);
            center = { x: loc.x, y: loc.y + height, z: loc.z };
        } catch {}
    }
    return { width, height, center };
}

export function createChronosVisuals({ spawnParticleSafe, MolangVariableMap }) {
    const cfg = CHRONOS_VISUAL_CONFIG;

    function renderCastConvergence(dimension, origin, castAge, castDuration) {
        if (castAge % 2 !== 0) return;
        const progress = Math.min(1, Math.max(0, castAge / Math.max(1, castDuration)));
        const radius = 6.2 * (1 - progress * 0.85);
        const baseAngle = castAge * 0.32;
        const cosBase = Math.cos(baseAngle),
            sinBase = Math.sin(baseAngle);
        const innerRadius = radius * 0.65;
        const outerY = origin.y + 0.25 + progress * 2.1;
        const innerY = origin.y + 0.15 + progress * 4.5;

        for (let arm = 0; arm < 6; arm++) {
            const cosA = cosBase * HEX_COS[arm] - sinBase * HEX_SIN[arm];
            const sinA = sinBase * HEX_COS[arm] + cosBase * HEX_SIN[arm];
            spawnParticleSafe(dimension, "minecraft:endrod", {
                x: origin.x + cosA * radius,
                y: outerY,
                z: origin.z + sinA * radius
            });
            if (arm % 2 === 0) {
                spawnParticleSafe(dimension, "minecraft:blue_flame_particle", {
                    x: origin.x + cosA * innerRadius,
                    y: innerY,
                    z: origin.z - sinA * innerRadius
                });
            }
        }
    }

    function renderShockwave(dimension, origin, waveAge, imploding = false) {
        if (
            !Number.isInteger(waveAge) ||
            waveAge < 0 ||
            waveAge > cfg.waveDurationTicks ||
            waveAge % cfg.waveFrameTicks !== 0
        ) {
            return 0;
        }
        const rawProgress = waveAge / cfg.waveDurationTicks;
        const progress = imploding ? 1 - rawProgress : rawProgress;
        const radius = 1.5 + (cfg.domainRadius - 1.5) * progress;
        const phase = waveAge * 0.09 * (imploding ? -1 : 1);
        const dirSign = imploding ? -1 : 1;
        let emitters = 0;

        function direction(angle, latitude) {
            const cosLat = Math.cos(latitude);
            return {
                x: Math.cos(angle) * cosLat,
                y: Math.sin(latitude),
                z: Math.sin(angle) * cosLat
            };
        }

        function emit(particleId, normal, dist, shard = false) {
            emitters++;
            try {
                let variables;
                if (shard) {
                    variables = new MolangVariableMap();
                    variables.setFloat("variable.chronos_wave_x", normal.x * dirSign);
                    variables.setFloat("variable.chronos_wave_y", normal.y * dirSign);
                    variables.setFloat("variable.chronos_wave_z", normal.z * dirSign);
                }
                spawnParticleSafe(
                    dimension,
                    particleId,
                    {
                        x: origin.x + normal.x * dist,
                        y: origin.y + 0.9 + normal.y * dist,
                        z: origin.z + normal.z * dist
                    },
                    variables
                );
            } catch {}
        }

        for (let i = 0; i < cfg.waveFrontPoints; i++) {
            const angle = (i * TWO_PI) / cfg.waveFrontPoints + phase;
            const normal = direction(angle, Math.sin(angle * 3 + phase) * 0.04);
            emit("minecraft:blue_flame_particle", normal, radius);
            if (i % 2 === 0) emit("minecraft:endrod", normal, radius);
            if (i % 3 === 0) emit("aethelgard:chronos_wave_shard", normal, radius, true);
        }

        for (let i = 0; i < cfg.waveWakePoints; i++) {
            const angle = (i * TWO_PI) / cfg.waveWakePoints - phase;
            emit(
                "minecraft:blue_flame_particle",
                { x: Math.cos(angle) * WAKE_COS_LAT, y: WAKE_SIN_LAT, z: Math.sin(angle) * WAKE_COS_LAT },
                radius * 0.88
            );
        }

        for (const sign of BAND_SIGNS) {
            const yComp = sign * BAND_SIN_LAT;
            for (let i = 0; i < cfg.waveBandPoints; i++) {
                const angle = (i * TWO_PI) / cfg.waveBandPoints + phase * sign;
                emit(
                    "minecraft:endrod",
                    { x: Math.cos(angle) * BAND_COS_LAT, y: yComp, z: Math.sin(angle) * BAND_COS_LAT },
                    radius
                );
            }
        }
        return emitters;
    }

    function renderDomainArena(dimension, origin, stasisAge, stasisDuration) {
        const R = cfg.domainRadius;

        // GPU-instanced suspended clockwork sigils across the 32-block sanctuary
        if (stasisAge % 14 === 1) {
            try {
                const vars = new MolangVariableMap();
                vars.setFloat("variable.chronos_radius", R - 4);
                spawnParticleSafe(
                    dimension,
                    "aethelgard:chronos_rune",
                    {
                        x: origin.x,
                        y: origin.y + 3.2,
                        z: origin.z
                    },
                    vars
                );
            } catch {}
        }

        // 32-block perimeter ring + 12 Roman horologium hour pillars
        if (stasisAge % 4 === 0) {
            const drift = stasisAge * 0.008;
            const cosD = Math.cos(drift),
                sinD = Math.sin(drift);
            const ringY = origin.y + 0.25;
            for (let i = 0; i < cfg.perimeterPoints; i++) {
                const cosA = cosD * PERIM_COS[i] - sinD * PERIM_SIN[i];
                const sinA = sinD * PERIM_COS[i] + cosD * PERIM_SIN[i];
                spawnParticleSafe(dimension, i % 2 === 0 ? "minecraft:blue_flame_particle" : "minecraft:endrod", {
                    x: origin.x + cosA * R,
                    y: ringY,
                    z: origin.z + sinA * R
                });
            }

            for (let hour = 0; hour < 12; hour++) {
                const hx = origin.x + HOUR_OFFSET_X[hour];
                const hz = origin.z + HOUR_OFFSET_Z[hour];
                const pillarTop = hour % 3 === 0 ? 4.2 : 2.2;
                for (let h = 0.6; h <= pillarTop; h += 1.2) {
                    spawnParticleSafe(dimension, "minecraft:endrod", { x: hx, y: origin.y + h, z: hz });
                }
            }
        }

        // Giant sweeping battlefield clock hands
        if (stasisAge % 2 === 0) {
            // Second hand sweeps one full 360-degree revolution every 10 seconds (200 ticks),
            // while the hour hand sweeps across the full 1-minute stasis duration.
            const secondAngle = -HALF_PI + ((stasisAge % 200) / 200) * TWO_PI;
            const cosM = Math.cos(secondAngle),
                sinM = Math.sin(secondAngle);
            for (let r = 2.4; r <= R - 0.8; r += cfg.handStepBlocks) {
                spawnParticleSafe(dimension, "minecraft:endrod", {
                    x: origin.x + cosM * r,
                    y: origin.y + 0.18,
                    z: origin.z + sinM * r
                });
            }

            if (stasisAge % 4 === 0) {
                const progress = Math.min(1, Math.max(0, stasisAge / Math.max(1, stasisDuration)));
                const hourAngle = -HALF_PI + progress * TWO_PI;
                const cosH = Math.cos(hourAngle),
                    sinH = Math.sin(hourAngle);
                for (let r = 2.0; r <= R * 0.48; r += 2.6) {
                    spawnParticleSafe(dimension, "minecraft:blue_flame_particle", {
                        x: origin.x + cosH * r,
                        y: origin.y + 0.18,
                        z: origin.z + sinH * r
                    });
                }
            }
        }
    }

    function renderVictimLock(entity) {
        const { width, height, center } = bodyBounds(entity);
        try {
            const vars = new MolangVariableMap();
            vars.setFloat("variable.chronos_width", width);
            vars.setFloat("variable.chronos_height", height);
            spawnParticleSafe(entity.dimension, "aethelgard:chronos_lock_halo", center, vars);
        } catch {}
    }

    function renderVictimRelease(entity) {
        const { width, height, center } = bodyBounds(entity);
        try {
            const vars = new MolangVariableMap();
            vars.setFloat("variable.chronos_width", width);
            vars.setFloat("variable.chronos_height", height);
            spawnParticleSafe(entity.dimension, "aethelgard:chronos_shatter", center, vars);
        } catch {}
    }

    return {
        renderCastConvergence,
        renderShockwave,
        renderDomainArena,
        renderVictimLock,
        renderVictimRelease
    };
}
