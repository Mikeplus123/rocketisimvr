import './ui/styles.css';
import './ui/flight.css';
import './ui/story.css';
import { Game } from './game';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const ui = document.getElementById('ui') as HTMLElement;

if (new URLSearchParams(location.search).has('gallery')) {
  // dev: every kit model on one page under neutral light (docs/STYLE.md)
  void import('./kit/gallery').then((m) => m.runGallery(canvas));
} else {
  try {
    new Game(canvas, ui);
  } catch (err) {
    console.error(err);
    ui.innerHTML = `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:auto;color:#4fc3f7;font:16px 'Segoe UI',sans-serif;text-align:center;padding:40px">
    RocketSim could not start.<br>WebGL 2 is required - please use a recent desktop browser.<br><br><small>${String(err)}</small></div>`;
  }
}
