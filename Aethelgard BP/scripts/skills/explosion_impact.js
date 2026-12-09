import { system } from "@minecraft/server";

const FLASH = "aethelgard:explosion_flash";
const FIREBALL = "aethelgard:explosion_fireball";
const FIRE_ROLL = "aethelgard:explosion_fire_roll";
const REFIRE = "aethelgard:explosion_reflare";
const SMOKE = "aethelgard:explosion_smoke";
const SMOKE_CAP = "aethelgard:explosion_smoke_cap";
const DUST = "aethelgard:explosion_ground_dust";
const RIBBON = "aethelgard:explosion_rupture";
const DEBRIS = "aethelgard:explosion_debris";
const REFLARES = [
    { tick: 18, height: 6.1, radius: 6, rotation: 0.30, volume: 4.4, pitch: 0.96 },
    { tick: 35, height: 5.2, radius: 8, rotation: 0.94, volume: 3.7, pitch: 0.89 },
    { tick: 55, height: 8.3, radius: 7.5, rotation: 1.54, volume: 4.3, pitch: 0.81 },
    { tick: 76, height: 4.4, radius: 9, rotation: 2.12, volume: 3.1, pitch: 0.73 }
];

// The visual aftermath stays at the impact point, independent of the caster's Lock.
export function showExplosionImpact(dimension, center, caster, spawnParticleSafe, playAt) {
    const ceiling = dimension.heightRange.max - 0.05;
    function emit(effect, x = 0, y = 0, z = 0) {
        spawnParticleSafe(dimension, effect, {
            x: center.x + x,
            y: Math.min(center.y + y, ceiling),
            z: center.z + z
        });
    }

    function scatter(effect, spread, y, count, rotation = 0) {
        const sectorAngle = 2 * Math.PI / count;
        for (let i = 0; i < count; i++) {
            const angle = rotation + (i + Math.random()) * sectorAngle;
            const distance = spread * (0.35 + Math.random() * 0.85);
            const height = y + (Math.random() - 0.5) * 1.2;
            emit(effect, distance * Math.cos(angle), height, distance * Math.sin(angle));
        }
    }

    function sound(id, volume, pitch = 1) {
        playAt(dimension, id, center, volume, pitch);
        try {
            if (!caster.isValid || caster.dimension.id !== dimension.id) return;
            const { x, y, z } = caster.location;
            const distance = Math.hypot(x - center.x, y - center.y, z - center.z);
            if (distance > 112) caster.playSound(id, { volume: 0.72, pitch });
        } catch { /* The local world mix remains audible to nearby listeners. */ }
    }

    sound("aethelgard.explosion_impact_crack", 6);
    sound("aethelgard.explosion_impact_rumble", 4);
    emit(FLASH, 0, 3.6);
    emit(FIREBALL, 0, 6.2);
    emit(DUST, 0, 0.45);
    scatter(DEBRIS, 3.8, 1.1, 7);
    scatter(RIBBON, 7.8, 2.3, 8, Math.PI / 12);

    system.runTimeout(() => {
        emit(SMOKE, 0, 8.5);
        scatter(FIRE_ROLL, 7, 4.1, 6, 0.3);
    }, 3);
    system.runTimeout(() => {
        scatter(SMOKE, 4.3, 11.5, 3, 0.7);
        scatter(RIBBON, 11.4, 4.5, 6, 0.1);
    }, 9);
    system.runTimeout(() => emit(SMOKE_CAP, -1.4, 26, 2.1), 23);
    system.runTimeout(() => emit(SMOKE_CAP, 1, 29, -1.3), 43);

    for (const { tick, height, radius, rotation, volume, pitch } of REFLARES) {
        system.runTimeout(() => {
            sound("aethelgard.explosion_impact_pulse", volume, pitch);
            emit(REFIRE, 0, height);
            scatter(FIRE_ROLL, radius, height * 0.73, 4, rotation);
            scatter(RIBBON, radius + 5.3, 2.4, 5, rotation + 0.35);
            scatter(DEBRIS, radius * 0.72, 1.3, 3, rotation);
        }, tick);
    }
}
