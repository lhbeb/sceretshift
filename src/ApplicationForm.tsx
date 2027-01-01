import React, { useEffect, useState, useRef } from 'react';
import Webcam from 'react-webcam';
import { Camera, Loader2, ArrowLeft, ChevronDown, Check, RotateCcw, MapPin, Eye, X, SwitchCamera, Flashlight, AlertCircle } from 'lucide-react';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { ADMIN_SESSION_KEY, isAdminLoggedIn } from './lib/adminSession';
import { searchUSAddresses, type AddressSuggestion } from './lib/addressLookup';
import {
  analyzePhotoQuality,
  applyContinuousFocus,
  buildCameraConstraints,
  captureHighQualityPhoto,
  dataUrlToFile,
  getCameraErrorMessage,
  isCameraEnvironmentSupported,
  normalizeVideoMetadata,
  pickSupportedRecorderMimeType,
  setCameraTorch,
  stopVideoElementStream,
  supportsCameraTorch,
  triggerHaptic,
  type CameraFacingMode,
} from './lib/camera';

type FormStep = 'personal' | 'documents' | 'video' | 'complete';
type DriverRole = 'cdl' | 'non-cdl' | '';

interface PersonalInfo {
  driverRole: DriverRole;
  firstName: string;
  lastName: string;
  email: string;
  address: string;
  city: string;
  state: string;
  phoneNumber: string;
}

interface StoredDraft extends Partial<PersonalInfo> {
  applicationId?: string | null;
  paperFolder?: string | null;
}

interface ApplicationFormProps {
  onBackToHome?: () => void;
}

const STATES = [
  'Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'Connecticut', 'Delaware',
  'Florida', 'Georgia', 'Hawaii', 'Idaho', 'Illinois', 'Indiana', 'Iowa', 'Kansas', 'Kentucky',
  'Louisiana', 'Maine', 'Maryland', 'Massachusetts', 'Michigan', 'Minnesota', 'Mississippi',
  'Missouri', 'Montana', 'Nebraska', 'Nevada', 'New Hampshire', 'New Jersey', 'New Mexico',
  'New York', 'North Carolina', 'North Dakota', 'Ohio', 'Oklahoma', 'Oregon', 'Pennsylvania',
  'Rhode Island', 'South Carolina', 'South Dakota', 'Tennessee', 'Texas', 'Utah', 'Vermont',
  'Virginia', 'Washington', 'West Virginia', 'Wisconsin', 'Wyoming',
];

const DEV_PLACEHOLDER_INFO: PersonalInfo = {
  driverRole: 'non-cdl',
  firstName: 'Alex',
  lastName: 'Tester',
  email: 'dev.tester@example.com',
  address: '200 Congress Avenue',
  city: 'Austin',
  state: 'Texas',
  phoneNumber: '(512) 555-0199',
};

const getInitialDriverRoleFromUrl = (): DriverRole => {
  const param = new URLSearchParams(window.location.search).get('role')?.toLowerCase();
  if (param === 'cdl' || param === 'non-cdl') return param;
  return '';
};

const APPLICATION_STEPS: { number: string; label: string; key: FormStep }[] = [
  { number: '1', label: 'Details', key: 'personal' },
  { number: '2', label: 'Photos', key: 'documents' },
  { number: '3', label: 'Video', key: 'video' },
  { number: '4', label: 'Summary', key: 'complete' },
];

const PARTNER_LOGOS = [
  { name: 'Amazon', src: 'https://i.ibb.co/qYTtFL2V/amazonpartner1.webp' },
  { name: 'Aramex', src: 'https://i.ibb.co/KcQ45VR2/aramexpartner2.webp' },
  { name: 'DoorDash', src: 'https://i.ibb.co/qY55scL4/doordashpartner3.webp' },
  { name: 'FedEx', src: 'https://i.ibb.co/MD11HtCt/fedexpartner4.webp' },
  { name: 'Geopost', src: 'https://i.ibb.co/1GpdpwTT/geopostpartner5.webp' },
  { name: 'Uber', src: 'https://i.ibb.co/PGJ6QtB1/uberpartner6.webp' },
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_PATTERN = /^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ' -]*$/;

type PersonalField = 'name' | 'phoneNumber' | 'email' | 'state' | 'address' | 'city';
type PersonalFieldErrors = Partial<Record<PersonalField, string>>;

const formatPhoneNumber = (value: string) => {
  const digits = value.replace(/\D/g, '').slice(0, 10);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
};

const validatePersonalInfo = (info: PersonalInfo): PersonalFieldErrors => {
  const errors: PersonalFieldErrors = {};
  const fullName = `${info.firstName} ${info.lastName}`.trim();
  const phoneDigits = info.phoneNumber.replace(/\D/g, '');

  if (fullName.length < 3 || !fullName.includes(' ') || !NAME_PATTERN.test(fullName)) {
    errors.name = 'Enter your first and last name using letters only.';
  }
  if (phoneDigits.length !== 10) {
    errors.phoneNumber = 'Enter a valid 10-digit US phone number.';
  }
  if (!EMAIL_PATTERN.test(info.email.trim()) || info.email.trim().length > 254) {
    errors.email = 'Enter a valid email address, such as name@example.com.';
  }
  if (!info.state) errors.state = 'Select your state.';
  if (info.address.trim().length < 5) errors.address = 'Enter a complete street address.';
  if (info.city.trim().length < 2 || !NAME_PATTERN.test(info.city.trim())) {
    errors.city = 'Enter a valid city name.';
  }

  return errors;
};

const getErrorMessage = (error: unknown) => {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String((error as { message: unknown }).message);
  }
  return 'Please try again.';
};

export default function ApplicationForm({ onBackToHome }: ApplicationFormProps) {
  const [step, setStep] = useState<FormStep>('personal');
  const [personalInfo, setPersonalInfo] = useState<PersonalInfo>(() => ({
    driverRole: getInitialDriverRoleFromUrl(),
    firstName: '',
    lastName: '',
    email: '',
    address: '',
    city: '',
    state: '',
    phoneNumber: '',
  }));
  const [nameInput, setNameInput] = useState('');
  const [frontId, setFrontId] = useState<File | null>(null);
  const [backId, setBackId] = useState<File | null>(null);
  const [frontPreview, setFrontPreview] = useState<string | null>(null);
  const [backPreview, setBackPreview] = useState<string | null>(null);
  const [previewModalSide, setPreviewModalSide] = useState<'front' | 'back' | null>(null);
  const [applicationId, setApplicationId] = useState<string | null>(null);
  const [paperFolder, setPaperFolder] = useState<string | null>(null);
  const [activeCameraSide, setActiveCameraSide] = useState<'front' | 'back' | null>(null);
  const [isPhotoCameraReady, setIsPhotoCameraReady] = useState(false);
  const [isCapturingPhoto, setIsCapturingPhoto] = useState(false);
  const [showShutterFlash, setShowShutterFlash] = useState(false);
  const [photoCameraError, setPhotoCameraError] = useState('');
  const [photoCameraRetryKey, setPhotoCameraRetryKey] = useState(0);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchEnabled, setTorchEnabled] = useState(false);
  const [pendingCapture, setPendingCapture] = useState<{
    side: 'front' | 'back';
    file: File;
    previewUrl: string;
    qualityHint: string | null;
  } | null>(null);
  const [photoFacingMode, setPhotoFacingMode] = useState<CameraFacingMode>('environment');
  const [photoUseRelaxedConstraints, setPhotoUseRelaxedConstraints] = useState(false);
  const videoFacingMode: CameraFacingMode = 'user';
  const [videoUseRelaxedConstraints, setVideoUseRelaxedConstraints] = useState(false);
  const [videoCameraError, setVideoCameraError] = useState('');
  const [videoCameraRetryKey, setVideoCameraRetryKey] = useState(0);
  const [isVideoCameraReady, setIsVideoCameraReady] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordedVideo, setRecordedVideo] = useState<{ blob: Blob; url: string; duration: number } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionStage, setSubmissionStage] = useState<'idle' | 'saving-details' | 'uploading-photos' | 'uploading-video' | 'saving'>('idle');
  const [submissionError, setSubmissionError] = useState('');
  const [personalFieldErrors, setPersonalFieldErrors] = useState<PersonalFieldErrors>({});
  const [draftSaved, setDraftSaved] = useState(false);
  const [isAdminDevMode, setIsAdminDevMode] = useState(() => isAdminLoggedIn());
  const [addressSuggestions, setAddressSuggestions] = useState<AddressSuggestion[]>([]);
  const [isSearchingAddress, setIsSearchingAddress] = useState(false);
  const [showAddressDropdown, setShowAddressDropdown] = useState(false);
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(-1);
  const addressContainerRef = useRef<HTMLDivElement>(null);
  const suppressNextLookupRef = useRef(false);
  const submissionStartedRef = useRef(false);
  const photoWebcamRef = useRef<Webcam>(null);
  const webcamRef = useRef<Webcam>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordingTimeoutRef = useRef<number | null>(null);
  const recordingIntervalRef = useRef<number | null>(null);

  useEffect(() => {
    document.title = 'KuickShift | Driver Application';
  }, []);

  useEffect(() => {
    const syncAdminMode = (event: StorageEvent) => {
      if (event.key === ADMIN_SESSION_KEY || event.key === null) {
        setIsAdminDevMode(isAdminLoggedIn());
      }
    };
    window.addEventListener('storage', syncAdminMode);
    return () => window.removeEventListener('storage', syncAdminMode);
  }, []);

  useEffect(() => {
    const saved = window.localStorage.getItem('kuickshift-application-draft');
    if (saved) {
      try {
        const draft = JSON.parse(saved) as StoredDraft;
        const hasApplicantDetails = Boolean(
          draft.firstName?.trim() || draft.lastName?.trim() || draft.email?.trim() ||
          draft.phoneNumber?.trim() || draft.address?.trim() || draft.city?.trim()
        );
        if (hasApplicantDetails) {
          const urlRole = getInitialDriverRoleFromUrl();
          setPersonalInfo((current) => ({
            ...current,
            driverRole: urlRole || draft.driverRole || current.driverRole,
            firstName: draft.firstName ?? current.firstName,
            lastName: draft.lastName ?? current.lastName,
            email: draft.email ?? current.email,
            address: draft.address ?? current.address,
            city: draft.city ?? current.city,
            state: draft.state ?? current.state,
            phoneNumber: draft.phoneNumber ?? current.phoneNumber,
          }));
          setNameInput([draft.firstName, draft.lastName].filter(Boolean).join(' '));
          if (draft.applicationId) setApplicationId(draft.applicationId);
          if (draft.paperFolder) setPaperFolder(draft.paperFolder);
          setDraftSaved(true);
        } else {
          window.localStorage.removeItem('kuickshift-application-draft');
        }
      } catch {
        window.localStorage.removeItem('kuickshift-application-draft');
      }
    }
  }, []);

  useEffect(() => {
    const hasAnyInput = Boolean(
      personalInfo.firstName.trim() || personalInfo.lastName.trim() || personalInfo.email.trim() ||
      personalInfo.phoneNumber.trim() || personalInfo.address.trim() || personalInfo.city.trim() ||
      personalInfo.state
    );
    if (!hasAnyInput) return;

    const timeout = window.setTimeout(() => {
      const draft: StoredDraft = {
        ...personalInfo,
        applicationId,
        paperFolder,
      };
      window.localStorage.setItem('kuickshift-application-draft', JSON.stringify(draft));
      setDraftSaved(true);
    }, 500);
    return () => window.clearTimeout(timeout);
  }, [personalInfo, applicationId, paperFolder]);

  useEffect(() => () => {
    if (recordingTimeoutRef.current) window.clearTimeout(recordingTimeoutRef.current);
    if (recordingIntervalRef.current) window.clearInterval(recordingIntervalRef.current);
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.onstop = null;
      mediaRecorderRef.current.stop();
    }
    stopVideoElementStream(photoWebcamRef.current?.video);
    stopVideoElementStream(webcamRef.current?.video);
  }, []);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        addressContainerRef.current &&
        !addressContainerRef.current.contains(event.target as Node)
      ) {
        setShowAddressDropdown(false);
        setActiveSuggestionIndex(-1);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => {
    if (step !== 'personal') return;
    if (suppressNextLookupRef.current) {
      suppressNextLookupRef.current = false;
      return;
    }

    const query = personalInfo.address.trim();
    if (query.length < 3) {
      setAddressSuggestions([]);
      setIsSearchingAddress(false);
      return;
    }

    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setIsSearchingAddress(true);
      const results = await searchUSAddresses(query, personalInfo.state, controller.signal);
      if (!controller.signal.aborted) {
        setAddressSuggestions(results);
        setActiveSuggestionIndex(-1);
        setIsSearchingAddress(false);
      }
    }, 300);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [personalInfo.address, personalInfo.state, step]);

  const handleSelectAddressSuggestion = (suggestion: AddressSuggestion) => {
    suppressNextLookupRef.current = true;
    const matchedState = STATES.find(
      (stateName) => stateName.toLowerCase() === suggestion.state.toLowerCase(),
    );
    setPersonalInfo((prev) => ({
      ...prev,
      address: suggestion.streetAddress.slice(0, 160),
      city: suggestion.city ? suggestion.city.slice(0, 80) : prev.city,
      state: matchedState || prev.state,
    }));
    clearPersonalFieldError('address');
    if (suggestion.city) clearPersonalFieldError('city');
    if (matchedState) clearPersonalFieldError('state');
    setAddressSuggestions([]);
    setShowAddressDropdown(false);
    setActiveSuggestionIndex(-1);
  };

  const getOrCreateFolderName = () => {
    if (paperFolder) return paperFolder;
    const timestamp = new Date().getTime();
    const randomString = Math.random().toString(36).substring(2, 8);
    const created = `application_${timestamp}_${randomString}`;
    setPaperFolder(created);
    return created;
  };

  const uploadToDocumentsBucket = async (
    file: Blob | File,
    filePath: string,
    contentType?: string,
  ): Promise<string> => {
    const { error } = await supabase.storage
      .from('documents')
      .upload(filePath, file, {
        upsert: true,
        ...(contentType ? { contentType } : {}),
      });

    if (error) throw error;
    return filePath;
  };

  const persistPersonalDetails = async (folderName: string): Promise<string> => {
    const personalInfoPath = `${folderName}/personal_info.txt`;
    const textFileBlob = createTextFile(personalInfo);
    await uploadToDocumentsBucket(textFileBlob, personalInfoPath);

    const payload = {
      first_name: personalInfo.firstName,
      last_name: personalInfo.lastName,
      email: personalInfo.email,
      address: personalInfo.address,
      city: personalInfo.city,
      state: personalInfo.state,
      phone_number: personalInfo.phoneNumber,
      paper_folder: folderName,
      personal_info_path: personalInfoPath,
    };

    if (applicationId) {
      const { data: updatedRow, error: updateError } = await supabase
        .from('job_applications')
        .update(payload)
        .eq('id', applicationId)
        .select('id')
        .maybeSingle();

      if (updateError) throw updateError;
      if (updatedRow?.id) return updatedRow.id;
    }

    const { data: insertedRow, error: insertError } = await supabase
      .from('job_applications')
      .insert({
        ...payload,
        status: 'pending',
        verification_status: 'pending',
      })
      .select('id')
      .single();

    if (insertError) throw insertError;
    setApplicationId(insertedRow.id);
    return insertedRow.id;
  };

  const handlePersonalInfoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setSubmissionError('');
    const errors = validatePersonalInfo(personalInfo);
    setPersonalFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setSubmissionError('Please correct the highlighted fields before continuing.');
      return;
    }
    if (!isSupabaseConfigured) {
      setSubmissionError('Application storage is not configured. Please check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
      return;
    }

    try {
      setIsSubmitting(true);
      setSubmissionStage('saving-details');
      const folderName = getOrCreateFolderName();
      const savedId = await persistPersonalDetails(folderName);
      window.localStorage.setItem(
        'kuickshift-application-draft',
        JSON.stringify({ ...personalInfo, applicationId: savedId, paperFolder: folderName }),
      );
      setDraftSaved(true);
      setStep('documents');
    } catch (error) {
      console.error('Error saving personal details:', error);
      setSubmissionError(`We couldn't save your details. ${getErrorMessage(error)}`);
    } finally {
      setIsSubmitting(false);
      setSubmissionStage('idle');
    }
  };

  const clearPersonalFieldError = (field: PersonalField) => {
    setPersonalFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  };

  const goToLandingPage = () => {
    if (onBackToHome) {
      onBackToHome();
    } else {
      window.location.assign('/');
    }
  };

  const clearRecordedVideo = () => {
    setRecordedVideo((prev) => {
      if (prev?.url) {
        URL.revokeObjectURL(prev.url);
      }
      return null;
    });
  };

  const closePhotoCamera = () => {
    if (torchEnabled) {
      void setCameraTorch(photoWebcamRef.current?.video, false);
    }
    stopVideoElementStream(photoWebcamRef.current?.video);
    setActiveCameraSide(null);
    setPendingCapture(null);
    setIsPhotoCameraReady(false);
    setTorchSupported(false);
    setTorchEnabled(false);
    setPhotoCameraError('');
  };

  const openFlyerCamera = (side: 'front' | 'back') => {
    setSubmissionError('');
    setPhotoCameraError('');
    setPendingCapture(null);
    const support = isCameraEnvironmentSupported();
    if (!support.ok) {
      setSubmissionError(support.reason);
      return;
    }
    if (!activeCameraSide) {
      setIsPhotoCameraReady(false);
      setPhotoUseRelaxedConstraints(false);
      setTorchSupported(false);
      setTorchEnabled(false);
    }
    setActiveCameraSide(side);
  };

  const retryPhotoCamera = () => {
    stopVideoElementStream(photoWebcamRef.current?.video);
    setPhotoCameraError('');
    setSubmissionError('');
    setIsPhotoCameraReady(false);
    setPhotoUseRelaxedConstraints(false);
    setPhotoCameraRetryKey((k) => k + 1);
  };

  const retryVideoCamera = () => {
    stopVideoElementStream(webcamRef.current?.video);
    setVideoCameraError('');
    setSubmissionError('');
    setIsVideoCameraReady(false);
    setVideoUseRelaxedConstraints(false);
    setVideoCameraRetryKey((k) => k + 1);
  };

  const togglePhotoTorch = async () => {
    const next = !torchEnabled;
    const ok = await setCameraTorch(photoWebcamRef.current?.video, next);
    if (ok) {
      setTorchEnabled(next);
      triggerHaptic(10);
    }
  };

  const flipPhotoCamera = () => {
    if (torchEnabled) {
      void setCameraTorch(photoWebcamRef.current?.video, false);
    }
    stopVideoElementStream(photoWebcamRef.current?.video);
    setIsPhotoCameraReady(false);
    setTorchSupported(false);
    setTorchEnabled(false);
    setPhotoUseRelaxedConstraints(false);
    setPhotoCameraError('');
    setSubmissionError('');
    setPhotoFacingMode((current) => (current === 'environment' ? 'user' : 'environment'));
  };

  useEffect(() => {
    const isFullscreenCameraOpen = Boolean(activeCameraSide) || step === 'video';
    if (!isFullscreenCameraOpen) return;
    const isMobile = window.matchMedia('(max-width: 768px)').matches;
    if (!isMobile) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [activeCameraSide, step]);

  // Keep phone screen awake while camera is open or video is uploading
  useEffect(() => {
    const needsWakeLock = Boolean(activeCameraSide) || step === 'video' || isSubmitting;
    if (!needsWakeLock) return;
    const wakeLockApi = (navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    }).wakeLock;
    if (!wakeLockApi) return;

    let released = false;
    let sentinel: { release: () => Promise<void> } | null = null;
    wakeLockApi.request('screen').then((s) => {
      if (released) {
        void s.release();
      } else {
        sentinel = s;
      }
    }).catch(() => {
      // Ignore if battery saver or browser blocks wake lock
    });

    return () => {
      released = true;
      if (sentinel) {
        void sentinel.release().catch(() => {});
      }
    };
  }, [activeCameraSide, step, isSubmitting]);

  useEffect(() => {
    return () => {
      if (recordedVideo?.url) {
        URL.revokeObjectURL(recordedVideo.url);
      }
    };
  }, [recordedVideo]);

  const captureFlyerPhoto = async () => {
    if (!activeCameraSide || isCapturingPhoto) return;
    setIsCapturingPhoto(true);
    triggerHaptic(18);
    setShowShutterFlash(true);
    window.setTimeout(() => setShowShutterFlash(false), 130);

    try {
      const filename = activeCameraSide === 'front' ? 'paper_front.jpg' : 'paper_back.jpg';
      const result = await captureHighQualityPhoto(photoWebcamRef.current?.video, filename);
      if (result) {
        const qualityHint = await analyzePhotoQuality(result.previewUrl);
        setPendingCapture({
          side: activeCameraSide,
          file: result.file,
          previewUrl: result.previewUrl,
          qualityHint,
        });
        setSubmissionError('');
        setPhotoCameraError('');
        return;
      }

      const fallbackScreenshot = photoWebcamRef.current?.getScreenshot();
      if (!fallbackScreenshot) {
        setPhotoCameraError('Camera is not ready yet. Wait a second for the image to appear and try again.');
        return;
      }
      const fallbackFile = dataUrlToFile(fallbackScreenshot, filename);
      const qualityHint = await analyzePhotoQuality(fallbackScreenshot);
      setPendingCapture({
        side: activeCameraSide,
        file: fallbackFile,
        previewUrl: fallbackScreenshot,
        qualityHint,
      });
      setSubmissionError('');
      setPhotoCameraError('');
    } finally {
      setIsCapturingPhoto(false);
    }
  };

  const confirmPendingPhoto = () => {
    if (!pendingCapture) return;
    triggerHaptic(12);
    const { side, file, previewUrl } = pendingCapture;
    if (side === 'front') {
      setFrontId(file);
      setFrontPreview(previewUrl);
      setPendingCapture(null);
      // Seamless continuous flow: jump straight to back capture if back isn't taken yet
      if (!backId) {
        setActiveCameraSide('back');
        return;
      }
    } else {
      setBackId(file);
      setBackPreview(previewUrl);
      setPendingCapture(null);
      if (!frontId) {
        setActiveCameraSide('front');
        return;
      }
    }
    closePhotoCamera();
  };

  const retakePendingPhoto = () => {
    triggerHaptic(10);
    setPendingCapture(null);
    setPhotoCameraError('');
  };

  const handleDocumentsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setSubmissionError('');
    if (!frontId || !backId) {
      setSubmissionError('Please capture live photos of both sides of your flyer to continue.');
      return;
    }
    if (!isSupabaseConfigured) {
      setSubmissionError('Application storage is not configured. Please check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
      return;
    }

    try {
      setIsSubmitting(true);
      setSubmissionStage('uploading-photos');
      const folderName = getOrCreateFolderName();
      const recordId = applicationId ?? (await persistPersonalDetails(folderName));
      const frontIdPath = `${folderName}/paper_front.${frontId.type === 'image/png' ? 'png' : frontId.type === 'image/webp' ? 'webp' : 'jpg'}`;
      const backIdPath = `${folderName}/paper_back.${backId.type === 'image/png' ? 'png' : backId.type === 'image/webp' ? 'webp' : 'jpg'}`;

      await Promise.all([
        uploadToDocumentsBucket(frontId, frontIdPath),
        uploadToDocumentsBucket(backId, backIdPath),
      ]);

      const { error: updateError } = await supabase
        .from('job_applications')
        .update({
          paper_folder: folderName,
          paper_front_path: frontIdPath,
          paper_back_path: backIdPath,
        })
        .eq('id', recordId);

      if (updateError) throw updateError;

      // Release Step 2 camera hardware explicitly before Step 3 opens its own stream
      // (prevents NotReadableError on Android Chrome and iOS Safari).
      closePhotoCamera();
      setIsVideoCameraReady(false);
      setVideoUseRelaxedConstraints(false);
      setStep('video');
    } catch (error) {
      console.error('Error saving flyer photos:', error);
      setSubmissionError(`We couldn't save your flyer photos. ${getErrorMessage(error)}`);
    } finally {
      setIsSubmitting(false);
      setSubmissionStage('idle');
    }
  };

  const clearRecordingTimers = () => {
    if (recordingTimeoutRef.current) {
      window.clearTimeout(recordingTimeoutRef.current);
      recordingTimeoutRef.current = null;
    }
    if (recordingIntervalRef.current) {
      window.clearInterval(recordingIntervalRef.current);
      recordingIntervalRef.current = null;
    }
  };

  const startRecording = () => {
    const support = isCameraEnvironmentSupported();
    if (!support.ok) {
      setSubmissionError(support.reason);
      return;
    }
    const stream = webcamRef.current?.video?.srcObject as MediaStream | null | undefined;
    if (!stream || stream.getVideoTracks().every((track) => track.readyState !== 'live')) {
      setSubmissionError('Camera access is not ready yet. Please allow camera access and wait for the preview to appear.');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setSubmissionError('Live video recording requires iOS Safari 14.5+ or a recent version of Chrome on Android.');
      return;
    }

    const preferredMimeType = pickSupportedRecorderMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = preferredMimeType
        ? new MediaRecorder(stream, { mimeType: preferredMimeType })
        : new MediaRecorder(stream);
    } catch {
      try {
        recorder = new MediaRecorder(stream);
      } catch (error) {
        setSubmissionError(`Unable to start video recording on this device. ${getErrorMessage(error)}`);
        return;
      }
    }

    const startedAt = performance.now();
    chunksRef.current = [];
    mediaRecorderRef.current = recorder;
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onerror = () => {
      clearRecordingTimers();
      setIsRecording(false);
      setSubmissionError('The recording failed. Please try again.');
    };
    recorder.onstop = () => {
      clearRecordingTimers();
      const rawType = recorder.mimeType || preferredMimeType || chunksRef.current[0]?.type;
      const { mimeType } = normalizeVideoMetadata(rawType);
      const blob = new Blob(chunksRef.current, { type: mimeType });
      if (!blob.size) {
        setSubmissionError('No video was captured. Please record for at least 3 seconds and try again.');
        return;
      }
      const duration = Math.max(1, Math.round((performance.now() - startedAt) / 1000));
      const previewUrl = URL.createObjectURL(blob);
      setRecordedVideo((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return { blob, url: previewUrl, duration };
      });
      setSubmissionError('');
    };

    // 1-second timeslice ensures iOS Safari & Android Chrome flush chunks reliably even on short recordings.
    try {
      recorder.start(1000);
    } catch {
      recorder.start();
    }

    triggerHaptic(20);
    setRecordingSeconds(0);
    recordingIntervalRef.current = window.setInterval(() => {
      setRecordingSeconds((prev) => Math.min(30, prev + 1));
    }, 1000);

    recordingTimeoutRef.current = window.setTimeout(() => {
      if (mediaRecorderRef.current?.state === 'recording') {
        try {
          mediaRecorderRef.current.requestData();
        } catch {
          // Ignore if unsupported
        }
        mediaRecorderRef.current.stop();
        setIsRecording(false);
        triggerHaptic(20);
      }
    }, 30_000);
    setSubmissionError('');
    setVideoCameraError('');
    setIsRecording(true);
  };

  const stopRecording = () => {
    clearRecordingTimers();
    if (mediaRecorderRef.current && isRecording) {
      triggerHaptic(18);
      try {
        mediaRecorderRef.current.requestData();
      } catch {
        // Ignore if unsupported on older browsers
      }
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  };

  const createTextFile = (data: PersonalInfo): Blob => {
    const roleLabel =
      data.driverRole === 'cdl'
        ? 'CDL driver (Class A or B)'
        : data.driverRole === 'non-cdl'
          ? 'Non-CDL driver'
          : 'Not specified';
    const content = `
Position: ${roleLabel}
First Name: ${data.firstName}
Last Name: ${data.lastName}
Email: ${data.email}
Address: ${data.address}
City: ${data.city}
State: ${data.state}
Phone Number: ${data.phoneNumber}
Submission Date: ${new Date().toISOString()}
    `.trim();

    return new Blob([content], { type: 'text/plain' });
  };

  const handleSubmission = async (videoBlob: Blob) => {
    if (submissionStartedRef.current || isSubmitting) return;
    if (!isSupabaseConfigured) {
      setSubmissionError('Application storage is not configured. Please check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
      return;
    }
    submissionStartedRef.current = true;
    try {
      setIsSubmitting(true);
      setSubmissionError('');
      setSubmissionStage('uploading-video');

      const folderName = getOrCreateFolderName();
      const recordId = applicationId ?? (await persistPersonalDetails(folderName));
      const { mimeType, extension } = normalizeVideoMetadata(videoBlob.type);
      const videoPath = `${folderName}/verification.${extension}`;

      await uploadToDocumentsBucket(videoBlob, videoPath, mimeType);

      setSubmissionStage('saving');
      const { error: applicationError } = await supabase
        .from('job_applications')
        .update({
          paper_folder: folderName,
          landscape_video_path: videoPath,
          verification_status: 'submitted',
          verification_submitted_at: new Date().toISOString(),
        })
        .eq('id', recordId);

      if (applicationError) throw applicationError;

      stopVideoElementStream(webcamRef.current?.video);
      clearRecordedVideo();
      window.localStorage.removeItem('kuickshift-application-draft');
      setApplicationId(null);
      setPaperFolder(null);
      setStep('complete');
    } catch (error) {
      console.error('Error submitting application:', error);
      setSubmissionError(`We couldn't submit your application. ${getErrorMessage(error)}`);
    } finally {
      setIsSubmitting(false);
      setSubmissionStage('idle');
      submissionStartedRef.current = false;
    }
  };

  const fillDevPlaceholder = () => {
    suppressNextLookupRef.current = true;
    setPersonalInfo(DEV_PLACEHOLDER_INFO);
    setNameInput(`${DEV_PLACEHOLDER_INFO.firstName} ${DEV_PLACEHOLDER_INFO.lastName}`);
    setPersonalFieldErrors({});
    setSubmissionError('');
    setShowAddressDropdown(false);
  };

  const jumpToStepInDev = (targetStep: FormStep) => {
    if (targetStep !== 'personal' && Object.keys(validatePersonalInfo(personalInfo)).length > 0) {
      fillDevPlaceholder();
    }
    closePhotoCamera();
    stopVideoElementStream(webcamRef.current?.video);
    setIsVideoCameraReady(false);
    setSubmissionError('');
    setStep(targetStep);
  };

  const clearDevDraft = () => {
    window.localStorage.removeItem('kuickshift-application-draft');
    setPersonalInfo({
      driverRole: '',
      firstName: '',
      lastName: '',
      email: '',
      address: '',
      city: '',
      state: '',
      phoneNumber: '',
    });
    setNameInput('');
    setApplicationId(null);
    setPaperFolder(null);
    setFrontId(null);
    setBackId(null);
    setFrontPreview(null);
    setBackPreview(null);
    setActiveCameraSide(null);
    setIsPhotoCameraReady(false);
    setPersonalFieldErrors({});
    setSubmissionError('');
    setDraftSaved(false);
    setStep('personal');
  };

  return (
    <div className="application-shell min-h-screen bg-gray-50">
      <div className="max-w-4xl mx-auto px-4 py-8">
        {/* Header */}
        <div className="mb-8">
          <div className="flex justify-center mb-12">
            <button
              type="button"
              className="kuickshift-wordmark"
              onClick={goToLandingPage}
              aria-label="Go to KuickShift home page"
            >
              <img src="/logo.svg" alt="KuickShift" className="kuickshift-logo" />
            </button>
          </div>
          <button
            type="button"
            onClick={goToLandingPage}
            className="flex items-center text-red-600 font-medium mb-8"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5 mr-2" />
            Back
          </button>

          {/* Stepper */}
          <ol className="application-steps" aria-label="Application progress">
            {APPLICATION_STEPS.map((item, index) => {
              const currentIndex = APPLICATION_STEPS.findIndex((current) => current.key === step);
              const isActive = item.key === step;
              const isComplete = index < currentIndex;
              return (
                <li
                  className={`application-step ${isActive ? 'is-active' : ''} ${isComplete ? 'is-complete' : ''}`}
                  key={item.key}
                  aria-current={isActive ? 'step' : undefined}
                >
                  <div className="application-step-track">
                    <div className="application-step-marker">
                      {isComplete ? <Check size={18} strokeWidth={3} aria-label="Complete" /> : item.number}
                    </div>
                    {index < APPLICATION_STEPS.length - 1 && (
                      <span className="application-step-connector" aria-hidden="true" />
                    )}
                  </div>
                  <strong className="application-step-label">{item.label}</strong>
                  {isComplete && step !== 'complete' && !isRecording && !isSubmitting && (
                    <button
                      type="button"
                      className="absolute inset-0 z-10 cursor-pointer focus-visible:outline-2"
                      aria-label={`Edit ${item.label}`}
                      onClick={() => {
                        setSubmissionError('');
                        setStep(item.key);
                      }}
                    />
                  )}
                </li>
              );
            })}
          </ol>
          {submissionError && <p className="form-error" role="alert">{submissionError}</p>}
          {isAdminDevMode && (
            <div className="dev-toolbar" aria-label="Admin testing shortcuts">
              <span className="dev-toolbar-badge">ADMIN DEV</span>
              <button type="button" className="dev-toolbar-btn" onClick={fillDevPlaceholder}>
                Quick fill
              </button>
              <div className="dev-toolbar-steps">
                {APPLICATION_STEPS.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className={`dev-toolbar-btn ${step === item.key ? 'is-active' : ''}`}
                    onClick={() => jumpToStepInDev(item.key)}
                  >
                    {item.number}. {item.label}
                  </button>
                ))}
              </div>
              <button type="button" className="dev-toolbar-btn" onClick={clearDevDraft}>
                Reset
              </button>
            </div>
          )}
        </div>

        {/* Forms */}
        <div className="application-card bg-white rounded-lg shadow-sm p-8">
          {step === 'personal' && (
            <form onSubmit={handlePersonalInfoSubmit} noValidate className="application-form space-y-6">
              <div className="form-intro">
                <h2 className="text-2xl font-bold text-gray-900 mb-2">Your details</h2>
                <p className="text-gray-600">Enter your contact information.</p>
              </div>

              <div className="space-y-6">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Full Name</label>
                  <input
                    type="text"
                    placeholder="Enter your full name"
                    required
                    maxLength={80}
                    autoComplete="name"
                    aria-invalid={Boolean(personalFieldErrors.name)}
                    aria-describedby={personalFieldErrors.name ? 'name-error' : undefined}
                    className="w-full px-4 py-3 rounded-lg border border-gray-300 focus:ring-2 focus:ring-red-500 focus:border-red-500"
                    value={nameInput}
                    onChange={(e) => {
                      const cleaned = e.target.value
                        .replace(/[^A-Za-zÀ-ÖØ-öø-ÿ' -]/g, '')
                        .replace(/\s{2,}/g, ' ')
                        .slice(0, 80);
                      setNameInput(cleaned);
                      const parts = cleaned.trim().split(/\s+/).filter(Boolean);
                      const first = parts.shift() ?? '';
                      const last = parts.join(' ');
                      setPersonalInfo((prev) => ({
                        ...prev,
                        firstName: first,
                        lastName: last,
                      }));
                      clearPersonalFieldError('name');
                    }}
                  />
                  {personalFieldErrors.name && (
                    <p id="name-error" className="field-error" role="alert">{personalFieldErrors.name}</p>
                  )}
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Phone Number</label>
                  <div className="flex">
                    <div className="w-20 mr-2">
                      <div
                        className="w-full px-3 py-3 rounded-lg border border-gray-300 flex items-center justify-between"
                        aria-label="United States country code"
                      >
                        <img
                          src="https://flagcdn.com/w20/us.png"
                          alt="US"
                          className="w-6 h-4"
                        />
                        <span className="text-sm text-gray-600">+1</span>
                      </div>
                    </div>
                    <input
                      type="tel"
                      placeholder="(555) 000-0000"
                      required
                      inputMode="numeric"
                      maxLength={14}
                      autoComplete="tel"
                      aria-invalid={Boolean(personalFieldErrors.phoneNumber)}
                      aria-describedby={personalFieldErrors.phoneNumber ? 'phone-error' : undefined}
                      className="flex-1 px-4 py-3 rounded-lg border border-gray-300 focus:ring-2 focus:ring-red-500 focus:border-red-500"
                      value={personalInfo.phoneNumber}
                      onChange={(e) => {
                        setPersonalInfo((prev) => ({ ...prev, phoneNumber: formatPhoneNumber(e.target.value) }));
                        clearPersonalFieldError('phoneNumber');
                      }}
                    />
                  </div>
                  {personalFieldErrors.phoneNumber && (
                    <p id="phone-error" className="field-error" role="alert">{personalFieldErrors.phoneNumber}</p>
                  )}
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Email</label>
                  <input
                    type="email"
                    placeholder="Enter your email"
                    required
                    maxLength={254}
                    autoComplete="email"
                    inputMode="email"
                    aria-invalid={Boolean(personalFieldErrors.email)}
                    aria-describedby={personalFieldErrors.email ? 'email-error' : undefined}
                    className="w-full px-4 py-3 rounded-lg border border-gray-300 focus:ring-2 focus:ring-red-500 focus:border-red-500"
                    value={personalInfo.email}
                    onChange={(e) => {
                      setPersonalInfo((prev) => ({ ...prev, email: e.target.value.replace(/\s/g, '').slice(0, 254) }));
                      clearPersonalFieldError('email');
                    }}
                  />
                  {personalFieldErrors.email && (
                    <p id="email-error" className="field-error" role="alert">{personalFieldErrors.email}</p>
                  )}
                </div>

                <div ref={addressContainerRef} className="relative">
                  <label className="block text-sm font-medium text-gray-700 mb-1">Address</label>
                  <div className="relative">
                    <input
                      type="text"
                      placeholder="Start typing your street address"
                      required
                      minLength={5}
                      maxLength={160}
                      autoComplete="off"
                      role="combobox"
                      aria-autocomplete="list"
                      aria-expanded={showAddressDropdown && (addressSuggestions.length > 0 || isSearchingAddress)}
                      aria-controls="address-suggestions-list"
                      aria-invalid={Boolean(personalFieldErrors.address)}
                      aria-describedby={personalFieldErrors.address ? 'address-error' : undefined}
                      className="w-full px-4 py-3 pr-10 rounded-lg border border-gray-300 focus:ring-2 focus:ring-red-500 focus:border-red-500"
                      value={personalInfo.address}
                      onFocus={() => setShowAddressDropdown(true)}
                      onChange={(e) => {
                        setPersonalInfo((prev) => ({ ...prev, address: e.target.value.slice(0, 160) }));
                        setShowAddressDropdown(true);
                        clearPersonalFieldError('address');
                      }}
                      onKeyDown={(e) => {
                        if (!showAddressDropdown || !addressSuggestions.length) return;
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          setActiveSuggestionIndex((prev) => (prev + 1) % addressSuggestions.length);
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          setActiveSuggestionIndex((prev) =>
                            prev <= 0 ? addressSuggestions.length - 1 : prev - 1,
                          );
                        } else if (e.key === 'Enter' && activeSuggestionIndex >= 0) {
                          e.preventDefault();
                          handleSelectAddressSuggestion(addressSuggestions[activeSuggestionIndex]);
                        } else if (e.key === 'Escape') {
                          setShowAddressDropdown(false);
                          setActiveSuggestionIndex(-1);
                        }
                      }}
                    />
                    {isSearchingAddress && (
                      <Loader2
                        className="absolute right-3.5 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin text-gray-400 pointer-events-none"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  {showAddressDropdown && (isSearchingAddress || addressSuggestions.length > 0) && (
                    <ul
                      id="address-suggestions-list"
                      role="listbox"
                      className="address-suggestions"
                    >
                      {isSearchingAddress && addressSuggestions.length === 0 ? (
                        <li className="address-suggestion-status">Searching addresses…</li>
                      ) : (
                        addressSuggestions.map((suggestion, index) => {
                          const secondary = [
                            suggestion.city,
                            [suggestion.state, suggestion.postcode].filter(Boolean).join(' '),
                          ]
                            .filter(Boolean)
                            .join(', ');
                          return (
                            <li key={suggestion.id} role="option" aria-selected={index === activeSuggestionIndex}>
                              <button
                                type="button"
                                className={`address-suggestion-item ${index === activeSuggestionIndex ? 'is-active' : ''}`}
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  handleSelectAddressSuggestion(suggestion);
                                }}
                              >
                                <MapPin className="w-4 h-4 shrink-0 text-[#FB651F] mt-0.5" aria-hidden="true" />
                                <span className="min-w-0">
                                  <strong className="block text-sm text-[#102a4c] truncate">
                                    {suggestion.streetAddress}
                                  </strong>
                                  {secondary && (
                                    <span className="block text-xs text-gray-500 truncate">{secondary}</span>
                                  )}
                                </span>
                              </button>
                            </li>
                          );
                        })
                      )}
                    </ul>
                  )}
                  {personalFieldErrors.address && (
                    <p id="address-error" className="field-error" role="alert">{personalFieldErrors.address}</p>
                  )}
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">City</label>
                  <input
                    type="text"
                    placeholder="Enter your city"
                    required
                    minLength={2}
                    maxLength={80}
                    autoComplete="address-level2"
                    aria-invalid={Boolean(personalFieldErrors.city)}
                    aria-describedby={personalFieldErrors.city ? 'city-error' : undefined}
                    className="w-full px-4 py-3 rounded-lg border border-gray-300 focus:ring-2 focus:ring-red-500 focus:border-red-500"
                    value={personalInfo.city}
                    onChange={(e) => {
                      const city = e.target.value
                        .replace(/[^A-Za-zÀ-ÖØ-öø-ÿ' -]/g, '')
                        .replace(/\s{2,}/g, ' ')
                        .slice(0, 80);
                      setPersonalInfo((prev) => ({ ...prev, city }));
                      clearPersonalFieldError('city');
                    }}
                  />
                  {personalFieldErrors.city && (
                    <p id="city-error" className="field-error" role="alert">{personalFieldErrors.city}</p>
                  )}
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">State</label>
                  <div className="relative">
                    <select
                      required
                      className="w-full px-4 py-3 rounded-lg border border-gray-300 focus:ring-2 focus:ring-red-500 focus:border-red-500 appearance-none"
                      value={personalInfo.state}
                      aria-invalid={Boolean(personalFieldErrors.state)}
                      aria-describedby={personalFieldErrors.state ? 'state-error' : undefined}
                      onChange={(e) => {
                        setPersonalInfo((prev) => ({ ...prev, state: e.target.value }));
                        clearPersonalFieldError('state');
                      }}
                    >
                      <option value="" disabled>Select your state</option>
                      {STATES.map((state) => (
                        <option key={state} value={state}>{state}</option>
                      ))}
                    </select>
                    <ChevronDown className="absolute right-4 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400 pointer-events-none" />
                  </div>
                  {personalFieldErrors.state && (
                    <p id="state-error" className="field-error" role="alert">{personalFieldErrors.state}</p>
                  )}
                </div>
              </div>

              <p className="text-sm text-gray-600 mt-6">
                Next, take live front and back photos of your flyer and record a short video of the landscape.
              </p>

              {draftSaved && <p className="draft-status" role="status">Your progress is saved on this device.</p>}

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-3 px-4 bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 transition-colors"
              >
                {isSubmitting && submissionStage === 'saving-details' ? 'Saving details…' : 'Continue to flyer photos'}
              </button>
            </form>
          )}

          {step === 'documents' && (
            <form onSubmit={handleDocumentsSubmit} noValidate className="application-form space-y-6">
              <div className="form-intro">
                <h2 className="text-2xl font-bold text-gray-900 mb-2">Flyer photos</h2>
                <p className="text-gray-600">
                  Tap each side below to open your live camera and capture clear photos of the front and back of your flyer.
                </p>
              </div>

              {activeCameraSide && (
                <div className="flyer-camera-panel" role="dialog" aria-modal="true" aria-label={`Live camera for ${activeCameraSide} of flyer`}>
                  <div className="flyer-camera-topbar">
                    <span className="flyer-camera-title">
                      {pendingCapture
                        ? `Review ${pendingCapture.side} photo`
                        : `${activeCameraSide === 'front' ? 'Front of flyer' : 'Back of flyer'} · ${activeCameraSide === 'front' ? '1 of 2' : '2 of 2'}`}
                    </span>
                    <div className="flex items-center gap-2">
                      {!pendingCapture && torchSupported && (
                        <button
                          type="button"
                          onClick={togglePhotoTorch}
                          className={`flyer-camera-top-btn ${torchEnabled ? 'is-torch-on' : ''}`}
                          aria-label={torchEnabled ? 'Turn flash off' : 'Turn flash on'}
                          aria-pressed={torchEnabled}
                        >
                          <Flashlight className="w-4 h-4 mr-1" />
                          {torchEnabled ? 'Flash on' : 'Flash'}
                        </button>
                      )}
                      {!pendingCapture && (
                        <button
                          type="button"
                          onClick={flipPhotoCamera}
                          className="flyer-camera-top-btn"
                          aria-label="Flip camera"
                        >
                          <SwitchCamera className="w-4 h-4 mr-1" />
                          Flip
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={closePhotoCamera}
                        className="flyer-camera-top-btn is-cancel"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                  <div className="camera-viewport">
                    <Webcam
                      key={`photo-${photoFacingMode}-${photoUseRelaxedConstraints ? 'relaxed' : 'uhd'}-${photoCameraRetryKey}`}
                      ref={photoWebcamRef}
                      audio={false}
                      playsInline
                      muted
                      autoPlay
                      screenshotFormat="image/jpeg"
                      screenshotQuality={0.96}
                      className="camera-video"
                      videoConstraints={buildCameraConstraints(photoFacingMode, photoUseRelaxedConstraints, 'photo')}
                      onUserMedia={() => {
                        const video = photoWebcamRef.current?.video;
                        void applyContinuousFocus(video);
                        setTorchSupported(supportsCameraTorch(video));
                        setTorchEnabled(false);
                        setPhotoCameraError('');
                        if (video && video.readyState >= 2 && video.videoWidth > 0) {
                          setIsPhotoCameraReady(true);
                        }
                      }}
                      onLoadedMetadata={() => {
                        setTorchSupported(supportsCameraTorch(photoWebcamRef.current?.video));
                        setIsPhotoCameraReady(true);
                      }}
                      onCanPlay={() => setIsPhotoCameraReady(true)}
                      onUserMediaError={(err) => {
                        if (!photoUseRelaxedConstraints) {
                          setPhotoUseRelaxedConstraints(true);
                          return;
                        }
                        setIsPhotoCameraReady(false);
                        setPhotoCameraError(getCameraErrorMessage(err));
                      }}
                    />

                    {showShutterFlash && <div className="camera-shutter-flash" aria-hidden="true" />}

                    {!pendingCapture && !isPhotoCameraReady && !photoCameraError && (
                      <div className="camera-status-layer" role="status">
                        <Loader2 className="w-7 h-7 animate-spin text-white" />
                        <span>Starting camera…</span>
                      </div>
                    )}

                    {!pendingCapture && photoCameraError && (
                      <div className="camera-status-layer is-error" role="alert">
                        <AlertCircle className="w-7 h-7 text-white" />
                        <p>{photoCameraError}</p>
                        <button type="button" onClick={retryPhotoCamera} className="camera-secondary-pill">
                          <RotateCcw className="w-4 h-4 mr-1.5" />
                          Try again
                        </button>
                      </div>
                    )}

                    {pendingCapture ? (
                      <div className="camera-review-layer">
                        <img
                          src={pendingCapture.previewUrl}
                          alt={`Captured ${pendingCapture.side} of flyer`}
                          className="camera-review-image"
                        />
                        <div className="camera-review-overlay">
                          <div className="camera-guide-header">
                            {pendingCapture.qualityHint ? (
                              <span className="camera-guide-warn">{pendingCapture.qualityHint}</span>
                            ) : (
                              <span>Check that all four corners and text are clear</span>
                            )}
                          </div>
                          <div className="camera-review-actions">
                            <button
                              type="button"
                              onClick={retakePendingPhoto}
                              className="camera-secondary-pill"
                            >
                              <RotateCcw className="w-4 h-4 mr-1.5" />
                              Retake
                            </button>
                            <button
                              type="button"
                              onClick={confirmPendingPhoto}
                              className="camera-capture-btn"
                            >
                              <Check className="w-5 h-5 mr-1.5" />
                              {pendingCapture.side === 'front' && !backId
                                ? 'Use & scan back'
                                : pendingCapture.side === 'back' && !frontId
                                  ? 'Use & scan front'
                                  : 'Use photo'}
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="camera-guide-overlay">
                        <div className="camera-guide-header">
                          <span>
                            Center the {activeCameraSide === 'front' ? 'front' : 'back'} inside the card frame
                          </span>
                        </div>
                        <div className="camera-guide-frame is-card" aria-hidden="true">
                          <span className="camera-guide-corner is-tl" />
                          <span className="camera-guide-corner is-tr" />
                          <span className="camera-guide-corner is-bl" />
                          <span className="camera-guide-corner is-br" />
                        </div>
                        <div className="camera-guide-footer">
                          <div className="camera-guide-tips" aria-hidden="true">
                            <span>No cut edges</span>
                            <span>Good lighting</span>
                          </div>
                          <button
                            type="button"
                            onClick={captureFlyerPhoto}
                            disabled={!isPhotoCameraReady || isCapturingPhoto}
                            className="camera-capture-btn"
                          >
                            <Camera className="w-5 h-5 mr-2" />
                            {isCapturingPhoto
                              ? 'Capturing…'
                              : isPhotoCameraReady
                                ? `Capture ${activeCameraSide === 'front' ? 'front' : 'back'} photo`
                                : 'Starting camera…'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Front of flyer</label>
                  {frontId && frontPreview ? (
                    <div className="captured-summary-card">
                      <div className="captured-summary-main">
                        <span className="captured-status-badge" aria-hidden="true">
                          <Check className="w-4 h-4" strokeWidth={2.75} />
                        </span>
                        <div className="min-w-0">
                          <span className="upload-card-title block">Front photo captured</span>
                          <span className="upload-card-hint block">
                            Ready to submit · {Math.max(1, Math.round(frontId.size / 1024))} KB
                          </span>
                        </div>
                      </div>
                      <div className="captured-summary-actions">
                        <button
                          type="button"
                          onClick={() => setPreviewModalSide('front')}
                          className="captured-action-btn"
                        >
                          <Eye className="w-4 h-4 mr-1.5" />
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => openFlyerCamera('front')}
                          className="captured-action-btn"
                        >
                          <RotateCcw className="w-4 h-4 mr-1.5" />
                          Retake
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openFlyerCamera('front')}
                      className="upload-card"
                    >
                      <Camera className="upload-card-icon" aria-hidden="true" />
                      <span className="upload-card-title">Open camera for front of flyer</span>
                      <span className="upload-card-hint">Live camera capture only</span>
                    </button>
                  )}
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Back of flyer</label>
                  {backId && backPreview ? (
                    <div className="captured-summary-card">
                      <div className="captured-summary-main">
                        <span className="captured-status-badge" aria-hidden="true">
                          <Check className="w-4 h-4" strokeWidth={2.75} />
                        </span>
                        <div className="min-w-0">
                          <span className="upload-card-title block">Back photo captured</span>
                          <span className="upload-card-hint block">
                            Ready to submit · {Math.max(1, Math.round(backId.size / 1024))} KB
                          </span>
                        </div>
                      </div>
                      <div className="captured-summary-actions">
                        <button
                          type="button"
                          onClick={() => setPreviewModalSide('back')}
                          className="captured-action-btn"
                        >
                          <Eye className="w-4 h-4 mr-1.5" />
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => openFlyerCamera('back')}
                          className="captured-action-btn"
                        >
                          <RotateCcw className="w-4 h-4 mr-1.5" />
                          Retake
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openFlyerCamera('back')}
                      className="upload-card"
                    >
                      <Camera className="upload-card-icon" aria-hidden="true" />
                      <span className="upload-card-title">Open camera for back of flyer</span>
                      <span className="upload-card-hint">Live camera capture only</span>
                    </button>
                  )}
                </div>
              </div>

              {previewModalSide && (previewModalSide === 'front' ? frontPreview : backPreview) && (
                <div
                  className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
                  role="dialog"
                  aria-modal="true"
                  aria-label={`Captured ${previewModalSide} of flyer preview`}
                  onClick={() => setPreviewModalSide(null)}
                >
                  <div
                    className="bg-white w-full max-w-sm p-4 space-y-4 shadow-xl"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center justify-between">
                      <strong className="text-sm text-[#102a4c]">
                        {previewModalSide === 'front' ? 'Front of flyer' : 'Back of flyer'}
                      </strong>
                      <button
                        type="button"
                        onClick={() => setPreviewModalSide(null)}
                        className="p-1 text-gray-500 hover:text-gray-900"
                        aria-label="Close preview"
                      >
                        <X className="w-5 h-5" />
                      </button>
                    </div>
                    <img
                      src={previewModalSide === 'front' ? frontPreview ?? '' : backPreview ?? ''}
                      alt={`Captured ${previewModalSide} of flyer`}
                      className="captured-preview"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const side = previewModalSide;
                          setPreviewModalSide(null);
                          openFlyerCamera(side);
                        }}
                        className="captured-action-btn"
                      >
                        <RotateCcw className="w-4 h-4 mr-1.5" />
                        Retake
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewModalSide(null)}
                        className="px-4 py-2 bg-red-600 text-white text-sm font-semibold hover:bg-red-700"
                      >
                        Done
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex justify-between">
                <button
                  type="button"
                  onClick={() => {
                    closePhotoCamera();
                    setSubmissionError('');
                    setStep('personal');
                  }}
                  className="px-6 py-3 border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 transition-colors"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-6 py-3 bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 transition-colors"
                >
                  {isSubmitting && submissionStage === 'uploading-photos' ? 'Saving photos…' : 'Continue to landscape video'}
                </button>
              </div>
            </form>
          )}

          {step === 'video' && (
            <div className="application-form space-y-6">
              <div className="video-desktop-header">
                <div className="form-intro">
                  <h2 className="text-2xl font-bold text-gray-900 mb-2">Landscape video</h2>
                  <p className="text-gray-600">
                    {recordedVideo
                      ? 'Review your clip below. If everything looks clear, submit your application.'
                      : 'Record a short 3–30 second clip. You can review it before submitting.'}
                  </p>
                </div>
              </div>

              <div className="video-camera-stage">
                {isRecording && (
                  <div className="camera-progress-bar" aria-hidden="true">
                    <div
                      className="camera-progress-fill"
                      style={{ width: `${Math.min(100, (recordingSeconds / 30) * 100)}%` }}
                    />
                  </div>
                )}
                <div className="video-camera-mobile-topbar">
                  <button
                    type="button"
                    onClick={() => {
                      stopVideoElementStream(webcamRef.current?.video);
                      clearRecordedVideo();
                      setIsVideoCameraReady(false);
                      setSubmissionError('');
                      setVideoCameraError('');
                      setStep('documents');
                    }}
                    disabled={isRecording || isSubmitting}
                    className="flyer-camera-top-btn is-cancel disabled:opacity-50"
                  >
                    <ArrowLeft className="w-4 h-4 mr-1" />
                    Back
                  </button>
                  <span className="flyer-camera-title">
                    {recordedVideo
                      ? `Review clip (${recordedVideo.duration}s)`
                      : isRecording
                        ? `00:${String(recordingSeconds).padStart(2, '0')} / 00:30`
                        : 'Landscape video'}
                  </span>
                  <span className="w-16" aria-hidden="true" />
                </div>

                <div className="camera-viewport">
                  {!recordedVideo && (
                    <Webcam
                      key={`video-${videoFacingMode}-${videoUseRelaxedConstraints ? 'relaxed' : 'hd'}-${videoCameraRetryKey}`}
                      ref={webcamRef}
                      audio={false}
                      mirrored={videoFacingMode === 'user'}
                      playsInline
                      muted
                      autoPlay
                      className="camera-video"
                      videoConstraints={buildCameraConstraints(videoFacingMode, videoUseRelaxedConstraints, 'video')}
                      onUserMedia={() => {
                        const video = webcamRef.current?.video;
                        void applyContinuousFocus(video);
                        setVideoCameraError('');
                        if (video && video.readyState >= 2 && video.videoWidth > 0) {
                          setIsVideoCameraReady(true);
                        }
                      }}
                      onLoadedMetadata={() => setIsVideoCameraReady(true)}
                      onCanPlay={() => setIsVideoCameraReady(true)}
                      onUserMediaError={(err) => {
                        if (!videoUseRelaxedConstraints) {
                          setVideoUseRelaxedConstraints(true);
                          return;
                        }
                        setIsVideoCameraReady(false);
                        setVideoCameraError(getCameraErrorMessage(err));
                      }}
                    />
                  )}

                  {!recordedVideo && !isVideoCameraReady && !videoCameraError && (
                    <div className="camera-status-layer" role="status">
                      <Loader2 className="w-7 h-7 animate-spin text-white" />
                      <span>Starting front camera…</span>
                    </div>
                  )}

                  {!recordedVideo && videoCameraError && (
                    <div className="camera-status-layer is-error" role="alert">
                      <AlertCircle className="w-7 h-7 text-white" />
                      <p>{videoCameraError}</p>
                      <button type="button" onClick={retryVideoCamera} className="camera-secondary-pill">
                        <RotateCcw className="w-4 h-4 mr-1.5" />
                        Try again
                      </button>
                    </div>
                  )}

                  {isRecording && (
                    <div className="video-recording-pill absolute top-3 right-3 z-10 flex items-center space-x-2 bg-red-500 text-white px-3 py-1 rounded-full text-sm font-semibold">
                      <div className="w-2 h-2 bg-white rounded-full animate-pulse" />
                      <span>00:{String(recordingSeconds).padStart(2, '0')} / 00:30</span>
                    </div>
                  )}

                  {recordedVideo ? (
                    <div className="camera-review-layer">
                      <video
                        src={recordedVideo.url}
                        className="camera-video"
                        autoPlay
                        loop
                        muted
                        playsInline
                      />
                      <div className="camera-review-overlay">
                        <div className="camera-guide-header">
                          {submissionError ? (
                            <span className="camera-guide-error">{submissionError}</span>
                          ) : (
                            <span>Preview your {recordedVideo.duration}s clip before submitting</span>
                          )}
                        </div>
                        <div className="camera-review-actions">
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic(10);
                              clearRecordedVideo();
                              setSubmissionError('');
                              setIsVideoCameraReady(false);
                              setVideoCameraRetryKey((k) => k + 1);
                            }}
                            disabled={isSubmitting}
                            className="camera-secondary-pill disabled:opacity-50"
                          >
                            <RotateCcw className="w-4 h-4 mr-1.5" />
                            Record again
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSubmission(recordedVideo.blob)}
                            disabled={isSubmitting}
                            className="camera-capture-btn"
                          >
                            {isSubmitting ? (
                              <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                            ) : (
                              <Check className="w-5 h-5 mr-1.5" />
                            )}
                            {isSubmitting
                              ? submissionStage === 'saving'
                                ? 'Finalizing…'
                                : 'Uploading video…'
                              : submissionError
                                ? 'Try submitting again'
                                : 'Submit application'}
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="camera-guide-overlay">
                      <div className="camera-guide-header">
                        {submissionError ? (
                          <span className="camera-guide-error">{submissionError}</span>
                        ) : !isRecording ? (
                          <span>Hold steady and slowly pan across the landscape</span>
                        ) : null}
                      </div>
                      <div className={`camera-guide-circle ${isRecording ? 'is-recording' : ''}`} aria-hidden="true" />
                      <div className="camera-guide-footer">
                        <div className="camera-guide-tips" aria-hidden="true">
                          {isRecording ? (
                            <span>
                              {recordingSeconds < 3
                                ? `Keep holding steady… (${3 - recordingSeconds}s min)`
                                : 'Pan slowly · Tap Stop & review when ready'}
                            </span>
                          ) : (
                            <>
                              <span>Hold steady</span>
                              <span>Pan slowly</span>
                              <span>Good lighting</span>
                            </>
                          )}
                        </div>
                        {!isRecording ? (
                          <button
                            type="button"
                            onClick={startRecording}
                            disabled={isSubmitting || !isVideoCameraReady}
                            className="camera-capture-btn"
                          >
                            <Camera className="w-5 h-5 mr-2" />
                            {isVideoCameraReady ? 'Start Recording' : 'Starting camera…'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={stopRecording}
                            disabled={recordingSeconds < 3}
                            className="camera-capture-btn is-recording"
                          >
                            {recordingSeconds < 3
                              ? `Recording… 00:0${recordingSeconds}`
                              : 'Stop & review'}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="video-desktop-footer flex justify-between">
                <button
                  type="button"
                  onClick={() => {
                    stopVideoElementStream(webcamRef.current?.video);
                    clearRecordedVideo();
                    setIsVideoCameraReady(false);
                    setSubmissionError('');
                    setVideoCameraError('');
                    setStep('documents');
                  }}
                  className="px-6 py-3 border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 transition-colors"
                  disabled={isRecording || isSubmitting}
                >
                  Back
                </button>
              </div>
            </div>
          )}

          {step === 'complete' && (
            <div className="text-center space-y-6">
              <div>
                <h2 className="text-2xl font-bold text-gray-900 mb-4">Application Submitted!</h2>
                <p className="text-gray-600">
                  Thanks — your application is safely on its way. Our team will review your details and contact you using the information you provided.
                </p>
              </div>
              <button
                type="button"
                onClick={goToLandingPage}
                className="px-6 py-3 bg-red-600 text-white hover:bg-red-700 transition-colors font-semibold"
              >
                Return to home
              </button>
            </div>
          )}

          {isSubmitting && (
            <div className="fixed inset-0 z-50 bg-gray-500 bg-opacity-75 flex items-center justify-center">
              <div className="bg-white p-6 rounded-lg shadow-xl flex items-center space-x-4">
                <Loader2 className="w-8 h-8 animate-spin text-red-500" />
                <span className="text-lg font-medium">
                  {submissionStage === 'saving-details'
                    ? 'Saving your details…'
                    : submissionStage === 'uploading-photos'
                      ? 'Saving flyer photos…'
                      : submissionStage === 'uploading-video'
                        ? 'Uploading landscape video…'
                        : 'Finalizing your application…'}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Partner Logos */}
        <div className="partner-section mt-16 text-center">
          <p className="partner-eyebrow">Trusted delivery partners</p>
          <div className="partner-logo-grid">
            {PARTNER_LOGOS.map((partner) => (
              <div className="partner-logo-tile" key={partner.name}>
                <img src={partner.src} alt={partner.name} className="partner-logo" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
