import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHarness } from "./bedrock-harness.mjs";

const readJson = async file => JSON.parse(await readFile(new URL("../" + file, import.meta.url), "utf8"));

test("Spell Wheel selection and both guide languages expose Gravitation Pull while preserving Susano, Close and Info", async () => {
    const h = await createHarness();
    const { createSpellWheel, SPELL_WHEEL_SKILLS } = await h.load("ui/spell_wheel.js");
    const { buildGuideForm, navigateGuide } = await h.load("ui/spell_guide.js");
    const player = h.entity({ typeId: "minecraft:player", catalyst: true });
    const equipped = new Map();
    const wheel = createSpellWheel({
        system: h.system, activeCasting: new Set(), playerActiveSkill: equipped,
        playLoudSound() {}
    });
    assert.equal(wheel.open(player), true);
    await h.step();
    const form = h.forms.at(-1);
    assert.equal(form.buttons.length, 11);
    assert.ok(form.buttons[7].text.includes("Grav. Pull"));
    assert.ok(form.buttons[7].text.includes("100 Mana"));
    assert.equal(form.buttons[7].icon, "textures/items/ender_pearl");
    assert.ok(form.buttons[8].text.includes("Susano'o"));
    assert.ok(form.buttons[9].text.includes("Close"));
    assert.ok(form.buttons[10].text.includes("Info"));
    form.respond({ selection: 7 });
    await Promise.resolve();
    assert.equal(equipped.get(player.id), 7);
    assert.equal(wheel.isOpen(player.id), false);
    for (const language of ["id", "en"]) {
        const session = { page: "guide", language };
        const guide = buildGuideForm(session, SPELL_WHEEL_SKILLS, 700);
        const index = guide.buttons.findIndex(button => button.text === "Gravitation Pull");
        assert.ok(index > 1);
        navigateGuide(session, index, player);
        const detail = buildGuideForm(session, SPELL_WHEEL_SKILLS, 700);
        assert.ok(detail.bodyText.includes("100 Mana"));
        assert.ok(detail.bodyText.includes(language === "id" ? "radius 20 blok" : "within 20 blocks"));
        assert.ok(detail.bodyText.includes(language === "id" ? "1.8 detik" : "1.8 seconds"));
        assert.ok(detail.bodyText.includes(language === "id" ? "Asap putih" : "Vanilla white smoke"));
        assert.ok(detail.bodyText.includes(language === "id" ? "milikmu" : "YOUR"));
    }
});

test("all 11 custom UI collection indices match form order and ring buttons do not overlap", async () => {
    const ui = await readJson("Aethelgard RP/ui/server_form.json");
    const nodes = ui.aethelgard_wheel_panel.controls[1].wheel_nodes.controls.map(x => Object.values(x)[0]);
    assert.deepEqual(nodes.map(n => n.collection_index).sort((a, b) => a - b), Array.from({ length: 11 }, (_, i) => i));
    const centered = nodes.filter(n => !n.anchor_from);
    for (let i = 0; i < centered.length; i++) {
        const a = centered[i], [aw, ah] = a.$node_size ?? [64, 40];
        for (let j = i + 1; j < centered.length; j++) {
            const b = centered[j], [bw, bh] = b.$node_size ?? [64, 40];
            const overlaps = Math.abs(a.offset[0] - b.offset[0]) < (aw + bw) / 2 &&
                Math.abs(a.offset[1] - b.offset[1]) < (ah + bh) / 2;
            assert.equal(overlaps, false, `UI slots ${a.collection_index} and ${b.collection_index} overlap`);
        }
    }
});

async function mainFixture({ boundary = false } = {}) {
    const h = await createHarness();
    await h.load("main.js");
    const caster = h.entity({ typeId: "minecraft:player", catalyst: true });
    await h.step();
    async function select(index) {
        caster.isSneaking = true;
        h.world.afterEvents.itemUse.emit({ source: caster, itemStack: caster.inventory.getItem(0) });
        await h.step();
        const form = h.forms.at(-1);
        assert.ok(form, "main opens the actual wheel");
        form.respond({ selection: index });
        await Promise.resolve();
        caster.isSneaking = false;
        for (let i = 0; i < 6; i++) await h.step();
    }
    const use = () => h.world.afterEvents.itemUse.emit({ source: caster, itemStack: caster.inventory.getItem(0) });
    if (boundary) { await select(2); use(); await h.step(); }
    await select(7);
    assert.ok(caster.hud.includes("Gravitation Pull"));
    const target = h.entity({ location: { x: boundary ? 3 : 20, y: 0, z: 0 } });
    h.world.afterEvents.entityHurt.emit({ hurtEntity: target, damage: 1,
        damageSource: { damagingEntity: caster, cause: "entityAttack" } });
    use();
    await h.step();
    assert.equal(target.impulses.length, 1, "main's Use handler and tick update both reach the new skill");
    return { ...h, caster, target };
}

test("main.js routes the new skill through actual Use, mark, mana, HUD and update paths without target TP/damage", async () => {
    const h = await mainFixture();
    assert.ok(h.caster.hud.includes("M 900"));
    assert.ok(h.caster.hud.includes("Lock"));
    assert.equal(h.sounds.filter(sound => sound.id === "mob.breeze.inhale").length, 1);
    assert.ok(h.target.impulses[0].x < 0);
    assert.equal(h.target.teleports.length, 0);
    assert.equal(h.target.damages.length, 0);
    for (let t = 0; t < 35; t++) await h.step();
    assert.ok(h.caster.hud.includes("Lock"));
    await h.step();
    assert.ok(!h.caster.hud.includes("Lock"));
});

test("Absolute Boundary exempts its pulled target instead of teleporting it away during the skill", async () => {
    const h = await mainFixture({ boundary: true });
    assert.ok(h.caster.hud.includes("Bnd"));
    assert.equal(h.target.teleports.length, 0);
    await h.step();
    assert.equal(h.target.impulses.length, 2);
    assert.equal(h.target.teleports.length, 0);
});

test("main lifecycle handlers stop impulses immediately on death, respawn, leave and dimension change", async () => {
    for (const name of ["entityDie", "playerSpawn", "playerLeave", "playerDimensionChange"]) {
        const h = await mainFixture();
        const event = name === "entityDie" ? { deadEntity: h.caster } :
            name === "playerLeave" ? { playerId: h.caster.id } : { player: h.caster, initialSpawn: false };
        h.world.afterEvents[name].emit(event);
        await h.step();
        assert.equal(h.target.impulses.length, 1, name);
    }
    const h = await mainFixture();
    h.world.afterEvents.entityDie.emit({ deadEntity: h.target });
    await h.step();
    assert.equal(h.target.impulses.length, 1, "target death");
    assert.ok(!h.caster.hud.includes("Lock"));
});

test("release manifests and resource dependency share the same incremented version", async () => {
    const bp = await readJson("Aethelgard BP/manifest.json"), rp = await readJson("Aethelgard RP/manifest.json");
    assert.deepEqual(bp.header.version, [1, 21, 10]);
    assert.deepEqual(rp.header.version, bp.header.version);
    for (const manifest of [bp, rp]) for (const module of manifest.modules) assert.deepEqual(module.version, bp.header.version);
    const dependency = bp.dependencies.find(dep => dep.uuid === rp.header.uuid);
    assert.deepEqual(dependency.version, rp.header.version);
});
