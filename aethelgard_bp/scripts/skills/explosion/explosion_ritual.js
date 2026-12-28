const TARGET_CIRCLE_COUNT = 13;
const TARGET_CIRCLE_SPACING = 4;
const FLAME = "minecraft:basic_flame_particle";
const BREATH = "minecraft:dragon_breath_trail";
const STARS = [
    "minecraft:blue_flame_particle",
    "minecraft:blue_flame_particle",
    "minecraft:blue_flame_particle",
    "minecraft:blue_flame_particle",
    "minecraft:blue_flame_particle",
    "minecraft:blue_flame_particle",
    "minecraft:villager_happy",
    "minecraft:witchspell",
    "minecraft:endrod"
];

export function createExplosionRitual({ buildUnitRing, spawnParticleSafe }) {
    const casterOuter = buildUnitRing(12);
    const casterInner = buildUnitRing(8);

    function createCircles() {
        return Array.from({ length: TARGET_CIRCLE_COUNT }, (_, i) => {
            const radius = 8 + Math.random() * 12;
            const innerNodes = 3 + Math.floor(Math.random() * 4);
            return {
                radius,
                height: i * TARGET_CIRCLE_SPACING,
                speed: (Math.random() > 0.5 ? 1 : -1) * (0.05 + Math.random() * 0.1),
                outer: buildUnitRing(Math.floor(radius * 2)),
                inner: buildUnitRing(innerNodes * 2)
            };
        });
    }

    function ring(dimension, center, points, radius, angle, particle, glints = false) {
        const sin = Math.sin(angle),
            cos = Math.cos(angle);
        for (let i = 0; i < points.count; i++) {
            const x = center.x + (cos * points.cos[i] - sin * points.sin[i]) * radius;
            const z = center.z + (sin * points.cos[i] + cos * points.sin[i]) * radius;
            spawnParticleSafe(dimension, particle, { x, y: center.y, z });
            if (glints && Math.random() < 0.15) {
                spawnParticleSafe(dimension, "minecraft:endrod", {
                    x: x + Math.random() - 0.5,
                    y: center.y + Math.random() - 0.5,
                    z: z + Math.random() - 0.5
                });
            }
        }
    }

    function stars(dimension, origin, count, radius, height) {
        for (let i = 0; i < count; i++) {
            const distance = Math.random() * radius;
            const angle = Math.random() * 2 * Math.PI;
            const y = origin.y + Math.random() * height;
            spawnParticleSafe(dimension, STARS[Math.floor(Math.random() * STARS.length)], {
                x: origin.x + Math.cos(angle) * distance,
                y,
                z: origin.z + Math.sin(angle) * distance
            });
        }
    }

    function paint(dimension, target, caster, circles, tick) {
        if (tick < 20) return;
        const elapsed = tick - 20;
        if (tick % 2 === 0) {
            stars(dimension, caster, 3, 2.5, 2.5);
            const foot = { x: caster.x, y: caster.y + 0.1, z: caster.z };
            ring(dimension, foot, casterOuter, 2, elapsed * 0.15, FLAME);
            ring(dimension, foot, casterInner, 1.2, elapsed * -0.2, BREATH);
        }

        stars(dimension, target, 10, 25, 25);
        // Alternate levels to retain the original half-rate updates for every circle.
        for (let i = tick % 2; i < circles.length; i += 2) {
            const { radius, height, speed, outer, inner } = circles[i];
            const center = { x: target.x, y: target.y + height, z: target.z };
            ring(dimension, center, outer, radius, elapsed * speed, FLAME, true);
            ring(dimension, center, inner, radius * 0.6, elapsed * -speed * 1.5, BREATH);
        }
    }

    return { createCircles, paint };
}
