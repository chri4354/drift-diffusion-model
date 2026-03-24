# Drift Diffusion Teaching Lab

This is a static browser-based simulation of a drift diffusion model for didactic use.

The first panel is a live animation rather than a pre-drawn plot: trajectories unfold in real time, can be paused, and can be reset for classroom discussion.

## Learning goals

- Show the speed-accuracy trade-off by varying decision boundaries and evidence quality.
- Let students inspect how drift, noise, bias, non-decision time, and drift variability shape behaviour.
- Compare immediate confidence with delayed confidence after pipeline evidence, following the key intuition from Calder-Travis, Bogacz, and Yeung (2023).

## GitHub Pages deployment

No build step is required.

1. Push this folder to a GitHub repository.
2. In GitHub, open `Settings > Pages`.
3. Under `Build and deployment`, choose `Deploy from a branch`.
4. Select the branch to publish and the `/ (root)` folder.
5. Save. GitHub Pages will serve `index.html`.

## Notes on the confidence model

The confidence panel is intentionally simplified for teaching. It is a Bayesian-style probability-correct readout inspired by:

- Calder-Travis, J., Bogacz, R., & Yeung, N. (2023). *Expressions for Bayesian confidence of drift diffusion observers in fluctuating stimuli tasks*. Journal of Mathematical Psychology, 117, 102815.

This app includes:

- pipeline evidence after the choice,
- across-trial drift variability,
- metacognitive noise.

It does not attempt to reproduce the full closed-form derivation from the paper.
