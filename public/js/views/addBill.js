import { extractBill } from '../api.js';
import { el } from '../dom.js';
import { cameraErrorMessage, inPageCameraSupported, startCamera } from '../camera.js';
import { prepareImage } from '../image.js';
import { applyItemMemory } from '../itemMemory.js';
import { profilesForScan } from '../layoutLearning.js';
import { supplierKey } from '../ledger.js';
import { matchKnownSupplier } from '../supplierMatch.js';
import { cycleText } from '../motion.js';
import { getData } from '../store.js';
import { t } from '../i18n.js';
import { renderBillForm } from './billForm.js';

const SCAN_STEPS = [
  'Straightening the photo…',
  'Reading every line…',
  'Finding the item table…',
  'Matching amounts to items…',
  'Checking the GST and totals…',
];

const corners = () =>
  ['tl', 'tr', 'bl', 'br'].map((corner) => el('span', { class: `scan-corner ${corner}`, 'aria-hidden': 'true' }));

/** The scanned bill, with a note when item names were snapped to ones this shop has already saved. */
function withMemoryNote(scanned, bills) {
  // OCR slips become earlier item names ("348" -> "34B").
  const { bill, corrections } = applyItemMemory(scanned, bills);
  if (corrections.length) {
    const fixed = corrections.map((c) => `"${c.from}" → "${c.to}"`).join(', ');
    bill.notes = [bill.notes, `Matched to your earlier bills: ${fixed}.`].filter(Boolean).join(' ');
  }
  return bill;
}

/** Shows the chosen photo with the scanning animation. */
function showScanPreview(frame, previewUrl) {
  frame.hidden = false;
  frame.classList.add('is-scanning');
  frame.replaceChildren(
    el('img', { class: 'preview', src: previewUrl, alt: 'Photo of the bill you selected' }),
    el('span', { class: 'scan-line', 'aria-hidden': 'true' }),
    ...corners(),
  );
}

/** Runs a scan and puts the bill form (filled in, or empty when the scan fails) on the page. */
function createScanner({ ctx, status, frame, formContainer }) {
  let lastPreviewUrl = '';
  const releasePreview = () => {
    if (lastPreviewUrl) {
      URL.revokeObjectURL(lastPreviewUrl);
      lastPreviewUrl = '';
    }
  };
  const onSaved = (record, persisted, { learned = '' } = {}) => {
    const saved = persisted ? 'Bill saved to the khata.' : 'Bill saved for now, but this phone’s storage is full.';
    ctx.toast(learned ? `${saved} ${learned}` : saved);
    ctx.navigate(`#/supplier/${encodeURIComponent(supplierKey(record.supplierName))}`);
  };
  const showForm = (initial = {}) => {
    renderBillForm(formContainer, { initial, onSaved, onCancel: () => ctx.navigate('#/') });
    formContainer.querySelector('input')?.focus();
  };

  const scanImage = async (getImage) => {
    formContainer.replaceChildren();
    status.setAttribute('aria-busy', 'true');
    status.textContent = 'Preparing the photo…';
    let stopSteps = () => {};
    try {
      const image = await getImage();
      releasePreview();
      lastPreviewUrl = image.previewUrl;
      showScanPreview(frame, image.previewUrl);
      // Wide screens: the photo sits beside the form so each line can be checked against it.
      frame.closest('.add-grid')?.classList.add('has-photo');
      stopSteps = cycleText(status, SCAN_STEPS);
      const { suppliers, bills } = getData();
      const scanned = matchKnownSupplier(await extractBill({ ...image, profiles: profilesForScan(suppliers) }), suppliers);
      stopSteps();
      status.textContent = 'Done. Check the numbers against the paper bill, then save.';
      renderBillForm(formContainer, {
        initial: { ...withMemoryNote(scanned, bills), fromAi: true },
        onSaved,
        onCancel: () => ctx.navigate('#/'),
      });
    } catch (error) {
      stopSteps();
      status.textContent = `${error.message} You can type the bill in below.`;
      showForm();
    } finally {
      frame.classList.remove('is-scanning');
      status.removeAttribute('aria-busy');
    }
  };

  return { scanImage, showForm, releasePreview };
}

/** The in-page camera: Chrome stays in front, so low-memory phones don't kill it mid-photo. */
function createViewfinder({ onShutter, onCancel }) {
  const video = el('video', { class: 'viewfinder-video', autoplay: true, muted: true, playsinline: true, 'aria-label': 'Camera view' });
  const shutter = el('button', { type: 'button', class: 'button primary block', onClick: onShutter }, 'Take the photo');
  const viewfinder = el(
    'div',
    { class: 'viewfinder stack', hidden: true },
    el('div', { class: 'viewfinder-frame' }, video, ...corners()),
    el('p', { class: 'camera-hint' }, 'Fit the whole bill inside the corners, hold steady, then tap the button.'),
    shutter,
    el('button', { type: 'button', class: 'button ghost block', onClick: onCancel }, 'Cancel'),
  );
  return { viewfinder, video, shutter };
}

/** A laptop or desktop with a mouse: offer upload and drag-and-drop instead of the camera. */
const isDesk = () => window.matchMedia?.('(min-width: 1024px) and (pointer: fine)').matches ?? false;

/** Lets a photo be dropped on `target` from the computer's files. */
function acceptDroppedPhoto(target, onFile) {
  const setDragging = (on) => target.classList.toggle('is-dragging', on);
  target.addEventListener('dragover', (event) => {
    event.preventDefault();
    setDragging(true);
  });
  target.addEventListener('dragleave', () => setDragging(false));
  target.addEventListener('drop', (event) => {
    event.preventDefault();
    setDragging(false);
    const file = [...(event.dataTransfer?.files ?? [])].find((item) => item.type.startsWith('image/'));
    if (file) onFile(file);
  });
}

/** A big "pick a photo" button used when the in-page camera is not available, or on a computer. */
function photoPickerButton(onClick, onFile) {
  const desk = isDesk();
  const button = el(
    'button',
    { type: 'button', class: `camera-target${desk ? ' is-upload' : ''}`, onClick },
    el('span', { class: 'camera-icon', 'aria-hidden': 'true' }),
    el('span', { class: 'camera-title' }, desk ? 'Upload the bill photo' : 'Choose the bill photo'),
    el(
      'span',
      { class: 'camera-hint' },
      desk ? 'Drop a photo or scan of the bill here, or click to choose one. Printed bills read best.' : 'Take the photo in your camera app first, then pick it here. Printed bills read best.',
    ),
  );
  if (desk) acceptDroppedPhoto(button, onFile);
  return button;
}

/** The hidden gallery picker; a chosen photo goes straight to the scanner. */
function galleryPicker(scanner) {
  return el('input', {
    type: 'file',
    id: 'bill-photo',
    hidden: true,
    'aria-hidden': 'true',
    accept: 'image/jpeg,image/png,image/webp',
    // No `capture`: forcing the phone's camera app is what gets Chrome killed on low-memory phones.
    onChange: (event) => {
      const [file] = event.target.files;
      event.target.value = '';
      if (file) scanner.scanImage(() => prepareImage(file));
    },
  });
}

const cameraButton = (onClick) =>
  el(
    'button',
    { type: 'button', class: 'camera-target', onClick },
    el('span', { class: 'camera-icon', 'aria-hidden': 'true' }),
    el('span', { class: 'camera-title' }, t('scanWithCamera')),
    el('span', { class: 'camera-hint' }, 'Lay the bill flat in good light. Printed bills read best.'),
  );

/** Camera (where the page can use it), gallery, or typing the bill in. */
function sourceChooser({ scanner, openCamera }) {
  const galleryInput = galleryPicker(scanner);
  const cameraTrigger = openCamera ? cameraButton(openCamera) : null;
  const chooser = el(
    'div',
    { class: 'stack' },
    cameraTrigger,
    galleryInput,
    openCamera
      ? el('button', { type: 'button', class: 'button ghost block', onClick: () => galleryInput.click() }, t('chooseGallery'))
      : photoPickerButton(() => galleryInput.click(), (file) => scanner.scanImage(() => prepareImage(file))),
    el('button', { type: 'button', class: 'button ghost block', onClick: () => scanner.showForm() }, t('orTypeItIn')),
  );
  return { chooser, cameraTrigger };
}

/** The ways to bring in a bill: camera, gallery, or typing it in. */
function createCameraControls({ status, frame, scanner }) {
  let camera = null;
  const closeCamera = ({ restoreFocus = false } = {}) => {
    camera?.stop();
    camera = null;
    viewfinder.hidden = true;
    chooser.hidden = false;
    if (restoreFocus) cameraTrigger?.focus();
  };
  const openCamera = async () => {
    status.textContent = 'Starting the camera…';
    try {
      chooser.hidden = true;
      viewfinder.hidden = false;
      frame.hidden = true;
      camera = await startCamera(video);
      status.textContent = '';
      shutter.focus();
    } catch (error) {
      closeCamera();
      status.textContent = cameraErrorMessage(error);
    }
  };
  const takePhoto = async () => {
    shutter.disabled = true;
    try {
      const photo = await camera.takePicture();
      closeCamera();
      scanner.scanImage(() => prepareImage(photo));
    } catch (error) {
      status.textContent = error.message;
    } finally {
      shutter.disabled = false;
    }
  };

  const { viewfinder, video, shutter } = createViewfinder({ onShutter: takePhoto, onCancel: () => closeCamera({ restoreFocus: true }) });
  const { chooser, cameraTrigger } = sourceChooser({ scanner, openCamera: inPageCameraSupported() && !isDesk() ? openCamera : null });
  return { chooser, viewfinder, stop: () => camera?.stop() };
}

export function renderAddBill(view, ctx) {
  const formContainer = el('div');
  const status = el('p', { class: 'status-line', 'aria-live': 'polite' });
  const frame = el('div', { class: 'scan-frame', hidden: true });
  const scanner = createScanner({ ctx, status, frame, formContainer });

  let photoCard;
  if (ctx.aiEnabled) {
    const { chooser, viewfinder, stop } = createCameraControls({ status, frame, scanner });
    // Leaving the screen must switch the camera light off and release any preview blob.
    window.addEventListener('hashchange', () => {
      stop();
      scanner.releasePreview();
    }, { once: true });
    photoCard = el(
      'section',
      { class: 'panel stack', 'aria-labelledby': 'scan-heading' },
      el('h2', { id: 'scan-heading', class: 'visually-hidden' }, 'Scan a bill'),
      chooser,
      viewfinder,
      status,
      frame,
    );
  } else {
    window.addEventListener('hashchange', scanner.releasePreview, { once: true });
    photoCard = el(
      'section',
      { class: 'panel', 'aria-labelledby': 'scan-heading' },
      el('h2', { id: 'scan-heading' }, t('enterBillHeading')),
      el('p', { class: 'muted' }, 'Photo scanning is not available right now, so type the bill details below.'),
    );
  }

  view.append(
    el('p', { class: 'eyebrow' }, t('addEyebrow')),
    el('h1', { tabindex: '-1', class: 'display' }, t('addHeading')),
    el('div', { class: 'add-grid' }, photoCard, formContainer),
  );
  if (!ctx.aiEnabled) scanner.showForm();
}
