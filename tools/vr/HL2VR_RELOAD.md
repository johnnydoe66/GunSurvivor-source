# Half-Life 2: VR Mod reload mechanics (research 2026-11-25, for the VR reload / SPAS pump task)

Sources: manual https://halflife2vr.com/manual/ [M]; Steam news app 658920 [N]; features https://halflife2vr.com/features/ [F];
thread https://steamcommunity.com/app/658920/discussions/0/5057002258662784026 [T]. No numeric radii/angles published anywhere.

General (magazine weapons)
- A on the weapon hand ejects; rounds left in the mag go with it (can be caught/picked up with Grip, rounds return) [M][N].
- New mag: off-hand Grip held near/behind the shoulder ("slightly expanded" zone 2022-09) [M][F][N]; haptic on eject + grab [N].
- Insert into the magwell; SMG accepts "in a wider radius around the reload point" [N].
- Chamber only when fired empty; subtle highlight on slide/handle the first few times [M].

SPAS-12
- Two hands required; pump after every shot [M].
- Pump: off-hand Grip on the forestock, pull toward the weapon hand, push back; both halves must complete or it will not fire;
  sound on each half [M]; pump ejects a shell visibly [N].
- Shells into the loading port under the gun between trigger and barrel; shells per gesture = cvar
  hlvr_shotgun_reload_shell_count [M][N]. Shell source = shoulder (likely, unconfirmed).
- After loading from empty: pump back + forward to chamber [M].

Pistol
- A eject, shoulder mag, insert; if empty: off-hand grabs the slide on top and pulls it back (Jan 2023) [M][N].

.357 revolver
- A swings the cylinder out; tilt muzzle up dumps shells (live rounds returned); load from shoulder; close by flick,
  off-hand push, or A again [M][N].

RPG: slide the rocket's tail into the front [M].

Simplified option "Quick Reload": A ejects, then lower the gun to the hip pointing at the ground and it reloads [M][N].

Comparables: Alyx shotgun 2 shells per gesture + full sound; Into the Radius racks with off-hand TRIGGER near the slide
rear with a dot on the grab point; Pavlov: empty pump will not go forward until a shell is loaded (2020, unconfirmed).
