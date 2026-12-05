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

export function renderAddBill(view, ctx) {
  const formContainer = el('div');
  const status = el('p', { class: 'status-line', 'aria-live': 'polite' });
  const frame = el('div', { class: 'scan-frame', hidden: true });

  const onSaved = (record, persisted, { learned = '' } = {}) => {
    const saved = persisted ? 'Bill saved to the khata.' : 'Bill saved for now, but this phone’s storage is full.';
    ctx.toast(learned ? `${saved} ${learned}` : saved);
    ctx.navigate(`#/supplier/${encodeURIComponent(supplierKey(record.supplierName))}`);
  };
  const showForm = (initial = {}) => {
    renderBillForm(formContainer, { initial, onSaved, onCancel: () => ctx.navigate('#/') });
    formContainer.querySelector('input')?.focus();
  };

  let camera = null;
  let cameraTrigger = null;
  let lastPreviewUrl = '';
  const releasePreview = () => {
    if (lastPreviewUrl) {
      URL.revokeObjectURL(lastPreviewUrl);
      lastPreviewUrl = '';
    }
  };
  const closeCamera = ({ restoreFocus = false } = {}) => {
    camera?.stop();
    camera = null;
    viewfinder.hidden = true;
    chooser.hidden = false;
    if (restoreFocus) cameraTrigger?.focus();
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
      frame.hidden = false;
      frame.classList.add('is-scanning');
      frame.replaceChildren(
        el('img', { class: 'preview', src: image.previewUrl, alt: 'Photo of the bill you selected' }),
        el('span', { class: 'scan-line', 'aria-hidden': 'true' }),
        ...['tl', 'tr', 'bl', 'br'].map((corner) => el('span', { class: `scan-corner ${corner}`, 'aria-hidden': 'true' })),
      );
      stopSteps = cycleText(status, SCAN_STEPS);
      const scanned = matchKnownSupplier(await extractBill({ ...image, profiles: profilesForScan(getData().suppliers) }), getData().suppliers);
      stopSteps();
      // Snap OCR slips to item names this shop has already saved ("348" -> "34B").
      const { bill, corrections } = applyItemMemory(scanned, getData().bills);
      if (corrections.length) {
        const fixed = corrections.map((c) => `"${c.from}" → "${c.to}"`).join(', ');
        bill.notes = [bill.notes, `Matched to your earlier bills: ${fixed}.`].filter(Boolean).join(' ');
      }
      status.textContent = 'Done. Check the numbers against the paper bill, then save.';
      renderBillForm(formContainer, { initial: { ...bill, fromAi: true }, onSaved, onCancel: () => ctx.navigate('#/') });
    } catch (error) {
      stopSteps();
      status.textContent = `${error.message} You can type the bill in below.`;
      showForm();
    } finally {
      frame.classList.remove('is-scanning');
      status.removeAttribute('aria-busy');
    }
  };

  const onPhotoChosen = (event) => {
    const [file] = event.target.files;
    event.target.value = '';
    if (file) scanImage(() => prepareImage(file));
  };

  // In-page camera: Chrome stays in front, so low-memory phones don't kill it mid-photo.
  const video = el('video', { class: 'viewfinder-video', autoplay: true, muted: true, playsinline: true, 'aria-label': 'Camera view' });
  const shutter = el('button', {
    type: 'button',
    class: 'button primary block',
    onClick: async () => {
      shutter.disabled = true;
      try {
        const photo = await camera.takePicture();
        closeCamera();
        scanImage(() => prepareImage(photo));
      } catch (error) {
        status.textContent = error.message;
      } finally {
        shutter.disabled = false;
      }
    },
  }, '◉ Take the photo');
  const viewfinder = el(
    'div',
    { class: 'viewfinder stack', hidden: true },
    el('div', { class: 'viewfinder-frame' }, video, ...['tl', 'tr', 'bl', 'br'].map((corner) => el('span', { class: `scan-corner ${corner}`, 'aria-hidden': 'true' }))),
    el('p', { class: 'camera-hint' }, 'Fit the whole bill inside the corners, hold steady, then tap the button.'),
    shutter,
    el('button', { type: 'button', class: 'button ghost block', onClick: () => closeCamera({ restoreFocus: true }) }, 'Cancel'),
  );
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
  // Leaving the screen must switch the camera light off and release any preview blob.
  window.addEventListener('hashchange', () => {
    camera?.stop();
    releasePreview();
  }, { once: true });

  const useInPageCamera = inPageCameraSupported();
  const galleryInput = el('input', {
    type: 'file',
    id: 'bill-photo',
    hidden: true,
    'aria-hidden': 'true',
    accept: 'image/jpeg,image/png,image/webp',
    // No `capture`: forcing the phone's camera app is what gets Chrome killed on low-memory phones.
    onChange: onPhotoChosen,
  });
  cameraTrigger = useInPageCamera
    ? el(
        'button',
        { type: 'button', class: 'camera-target', onClick: openCamera },
        el('span', { class: 'camera-icon', 'aria-hidden': 'true' }),
        el('span', { class: 'camera-title' }, t('scanWithCamera')),
        el('span', { class: 'camera-hint' }, 'Lay the bill flat in good light. Printed bills read best.'),
      )
    : null;
  const chooser = el(
    'div',
    { class: 'stack' },
    cameraTrigger,
    galleryInput,
    useInPageCamera
      ? el('button', { type: 'button', class: 'button ghost block', onClick: () => galleryInput.click() }, t('chooseGallery'))
      : el(
          'button',
          { type: 'button', class: 'camera-target', onClick: () => galleryInput.click() },
          el('span', { class: 'camera-icon', 'aria-hidden': 'true' }),
          el('span', { class: 'camera-title' }, 'Choose the bill photo'),
          el('span', { class: 'camera-hint' }, 'Take the photo in your camera app first, then pick it here. Printed bills read best.'),
        ),
    el('button', { type: 'button', class: 'button ghost block', onClick: () => showForm() }, t('orTypeItIn')),
  );

  const photoCard = ctx.aiEnabled
    ? el(
        'section',
        { class: 'panel stack', 'aria-labelledby': 'scan-heading' },
        el('h2', { id: 'scan-heading', class: 'visually-hidden' }, 'Scan a bill'),
        chooser,
        viewfinder,
        status,
        frame,
      )
    : el(
        'section',
        { class: 'panel', 'aria-labelledby': 'scan-heading' },
        el('h2', { id: 'scan-heading' }, t('enterBillHeading')),
        el('p', { class: 'muted' }, 'Photo scanning is not available right now, so type the bill details below.'),
      );

  view.append(
    el('p', { class: 'eyebrow' }, t('addEyebrow')),
    el('h1', { tabindex: '-1', class: 'display' }, t('addHeading')),
    photoCard,
    formContainer,
  );
  if (!ctx.aiEnabled) showForm();
}
