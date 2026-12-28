const WORLD_VOLUME = 0.85;
const LOCAL_VOLUME = 0.72;
const LOCAL_ACCENT_VOLUME = 0.48;

export function playSoundAt(
    dimension,
    soundId,
    location,
    { pitch = 1, volume = WORLD_VOLUME, fullVolumeDistance = 4, maxDistance = 40 } = {}
) {
    let listeners;
    try {
        listeners = dimension.getPlayers({ location, maxDistance });
    } catch {
        return;
    }

    for (const player of listeners) {
        try {
            const { x, y, z } = player.location;
            const distance = Math.hypot(x - location.x, y - location.y, z - location.z);
            if (distance >= maxDistance) continue;

            // Preserve a strong near field, then fade smoothly toward silence at the outer edge.
            const gain =
                distance <= fullVolumeDistance ? 1 : (maxDistance - distance) / (maxDistance - fullVolumeDistance);
            player.playSound(soundId, { location, pitch, volume: volume * gain });
        } catch {
            /* A listener may have left since the query. */
        }
    }
}

export function playSoundFor(player, soundId, { pitch = 1, accent = false } = {}) {
    try {
        player.playSound(soundId, { volume: accent ? LOCAL_ACCENT_VOLUME : LOCAL_VOLUME, pitch });
    } catch {
        /* The listener may have left. */
    }
}
