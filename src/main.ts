import './ui/styles.css';
import './ui/flight.css';
import { Game } from './game';
import { initPhysics } from './phys/physics';
import { installAudio } from './audio';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const ui = document.getElementById('ui') as HTMLElement;

void initPhysics().then(() => {
  try {
    installAudio();
    new Game(canvas, ui);
  } catch (err) {
    console.error(err);
    ui.innerHTML = `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:auto;color:#4fc3f7;font:16px 'Segoe UI',sans-serif;text-align:center;padding:40px">
    RocketSim could not start.<br>WebGL 2 is required - please use a recent desktop browser.<br><br><small>${String(err)}</small></div>`;
  }
});
