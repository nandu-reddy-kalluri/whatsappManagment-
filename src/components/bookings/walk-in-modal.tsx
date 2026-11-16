'use client';

import { useState, useEffect, useCallback } from 'react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import {
  Loader2,
  Calendar as CalendarIcon,
  Clock,
  User,
  Phone,
  Stethoscope,
  CheckCircle2,
  AlertCircle,
  Hash,
} from 'lucide-react';

export interface ResourceItem {
  id: string;
  name: string;
  department: string | null;
  role_title: string | null;
  is_active: boolean;
}

export interface ServiceItem {
  id: string;
  title: string;
  duration_minutes: number;
  price: number;
}

interface SlotItem {
  startTime: string;
  endTime: string;
  available: boolean;
}

interface WalkInModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onBookingCreated: () => void;
  initialResourceId?: string;
  initialDate?: string;
  initialTime?: string;
}

export function WalkInModal({
  open,
  onOpenChange,
  onBookingCreated,
  initialResourceId,
  initialDate,
  initialTime,
}: WalkInModalProps) {
  const [resources, setResources] = useState<ResourceItem[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [loadingMeta, setLoadingMeta] = useState(false);

  // Form states
  const [selectedResourceId, setSelectedResourceId] = useState<string>('');
  const [selectedServiceId, setSelectedServiceId] = useState<string>('');
  const [bookingDate, setBookingDate] = useState<string>('');
  const [startTime, setStartTime] = useState<string>('');
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [patientAge, setPatientAge] = useState<string>('');
  const [patientGender, setPatientGender] = useState<string>('female');
  const [notes, setNotes] = useState<string>('');

  // Slots state
  const [slots, setSlots] = useState<SlotItem[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const fetchMeta = useCallback(async () => {
    setLoadingMeta(true);
    try {
      const [resRes, srvRes] = await Promise.all([
        fetch('/api/resources'),
        fetch('/api/services'),
      ]);

      if (resRes.ok) {
        const data = await resRes.json();
        setResources(data.resources || []);
        if (!selectedResourceId && data.resources?.length > 0) {
          setSelectedResourceId(data.resources[0].id);
        }
      }

      if (srvRes.ok) {
        const data = await srvRes.json();
        setServices(data.services || []);
        if (!selectedServiceId && data.services?.length > 0) {
          setSelectedServiceId(data.services[0].id);
        }
      }
    } catch (e) {
      console.error('Failed to load doctors/services:', e);
    } finally {
      setLoadingMeta(false);
    }
  }, [selectedResourceId, selectedServiceId]);

  // Initialize defaults when opened
  useEffect(() => {
    if (open) {
      const now = new Date();
      const localToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const today = initialDate || localToday;
      setBookingDate(today);
      if (initialResourceId) setSelectedResourceId(initialResourceId);
      if (initialTime) setStartTime(initialTime);
      fetchMeta();
    }
  }, [open, initialDate, initialResourceId, initialTime, fetchMeta]);

  // Fetch slot availability whenever doctor or date changes
  const fetchAvailability = useCallback(async (resId: string, dateStr: string) => {
    if (!resId || !dateStr) return;
    setLoadingSlots(true);
    try {
      const res = await fetch(`/api/bookings/availability?resourceId=${resId}&date=${dateStr}&durationMinutes=15`);
      if (res.ok) {
        const data = await res.json();
        setSlots(data.slots || []);
      } else {
        setSlots([]);
      }
    } catch (e) {
      console.error('Failed to fetch slot availability:', e);
      setSlots([]);
    } finally {
      setLoadingSlots(false);
    }
  }, []);

  useEffect(() => {
    if (selectedResourceId && bookingDate) {
      fetchAvailability(selectedResourceId, bookingDate);
    }
  }, [selectedResourceId, bookingDate, fetchAvailability]);

  const selectedDoctor = resources.find((r) => r.id === selectedResourceId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!selectedResourceId) {
      toast.error('Please select a doctor/resource');
      return;
    }
    if (!bookingDate) {
      toast.error('Please choose an appointment date');
      return;
    }
    if (!startTime) {
      toast.error('Please select a time slot');
      return;
    }
    if (!customerName.trim()) {
      toast.error('Please enter the patient name');
      return;
    }
    if (!customerPhone.trim()) {
      toast.error('Please enter the patient phone number');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        resourceId: selectedResourceId,
        serviceId: selectedServiceId || null,
        channel: 'manual_reception',
        bookingDate,
        startTime,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        notes: notes.trim() || undefined,
        metadata: {
          age: patientAge ? Number(patientAge) : undefined,
          gender: patientGender,
          doctorName: selectedDoctor?.name,
          department: selectedDoctor?.department,
        },
      };

      const res = await fetch('/api/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (!res.ok) {
        if (res.status === 409) {
          toast.error(
            'Double-Booking Conflict: This slot was just reserved or overlaps with an existing appointment. Please pick another time.',
            { duration: 5000 }
          );
          fetchAvailability(selectedResourceId, bookingDate);
          return;
        }
        throw new Error(data.error || 'Failed to create booking');
      }

      toast.success(
        `Appointment Booked! Token #${data.booking?.token_number ?? 'Confirmed'} issued for ${customerName}.`,
        { duration: 6000 }
      );

      // Reset and close
      setCustomerName('');
      setCustomerPhone('');
      setNotes('');
      setPatientAge('');
      onBookingCreated();
      onOpenChange(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Booking failed';
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-500">
              <Stethoscope className="w-5 h-5" />
            </div>
            <div>
              <DialogTitle className="text-xl">Walk-in OPD / Manual Booking</DialogTitle>
              <DialogDescription>
                Schedule an appointment at reception. Automatically generates daily OPD token and prevents calendar conflicts.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 pt-2">
          {/* Doctor & Service Selection */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <User className="w-3.5 h-3.5" /> Doctor / Specialist *
              </Label>
              <Select
                value={selectedResourceId}
                onValueChange={(val) => {
                  setSelectedResourceId(val ?? '');
                  setStartTime('');
                }}
                disabled={loadingMeta}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select Doctor" />
                </SelectTrigger>
                <SelectContent>
                  {resources.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      <span className="font-medium">{r.name}</span>
                      <span className="text-xs text-muted-foreground ml-2">
                        ({r.department || r.role_title || 'General'})
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Stethoscope className="w-3.5 h-3.5" /> Service / OPD Type
              </Label>
              <Select
                value={selectedServiceId}
                onValueChange={(val) => setSelectedServiceId(val ?? '')}
                disabled={loadingMeta}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select Consultation Type" />
                </SelectTrigger>
                <SelectContent>
                  {services.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      <span>{s.title}</span>
                      <span className="text-xs text-emerald-500 font-semibold ml-2">
                        ₹{s.price} ({s.duration_minutes}m)
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Date & Time Slot */}
          <div className="space-y-2">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <CalendarIcon className="w-3.5 h-3.5" /> Booking Date *
                </Label>
                <Input
                  type="date"
                  value={bookingDate}
                  onChange={(e) => {
                    setBookingDate(e.target.value);
                    setStartTime('');
                  }}
                  min={new Date().toISOString().split('T')[0]}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" /> Selected Time *
                </Label>
                <Input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  required
                />
              </div>
            </div>

            {/* Quick Available Slots Pill Bar */}
            <div className="mt-2 p-3 rounded-lg border bg-muted/40">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-muted-foreground flex items-center gap-1">
                  <Clock className="w-3 h-3" /> Live Available Slots for {selectedDoctor?.name || 'Doctor'}:
                </span>
                {loadingSlots && (
                  <span className="text-xs text-muted-foreground flex items-center gap-1">
                    <Loader2 className="w-3 h-3 animate-spin" /> Checking slots...
                  </span>
                )}
              </div>

              {slots.length === 0 && !loadingSlots ? (
                <div className="text-xs text-amber-500 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5" /> No shifts or working hours scheduled for this day.
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto pr-1">
                  {slots.map((s) => {
                    const isSelected = startTime === s.startTime;
                    return (
                      <button
                        key={s.startTime}
                        type="button"
                        disabled={!s.available}
                        onClick={() => setStartTime(s.startTime)}
                        className={`text-xs px-2.5 py-1 rounded-md font-mono transition-all ${
                          !s.available
                            ? 'bg-muted text-muted-foreground/40 line-through cursor-not-allowed border border-transparent'
                            : isSelected
                            ? 'bg-primary text-primary-foreground font-semibold ring-2 ring-primary/40'
                            : 'bg-background hover:bg-emerald-500/10 hover:text-emerald-500 hover:border-emerald-500/40 border text-foreground'
                        }`}
                      >
                        {s.startTime}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Patient Details */}
          <div className="border-t pt-3 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Patient Identification
            </h4>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5" /> Full Name *
                </Label>
                <Input
                  placeholder="e.g. Ramesh Kumar"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5" /> Mobile Phone *
                </Label>
                <Input
                  placeholder="+919876543210"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Age (Years)</Label>
                <Input
                  type="number"
                  placeholder="e.g. 42"
                  value={patientAge}
                  onChange={(e) => setPatientAge(e.target.value)}
                  min="0"
                  max="125"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Gender</Label>
                <Select value={patientGender} onValueChange={(val) => setPatientGender(val ?? 'female')}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="female">Female</SelectItem>
                    <SelectItem value="male">Male</SelectItem>
                    <SelectItem value="other">Other / Child</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Symptoms / Reason for Visit</Label>
              <Input
                placeholder="e.g. Fever, joint pain, routine checkup"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>

          {/* OPD Token & Guarantee Banner */}
          <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/20 p-3 flex items-center justify-between text-xs text-emerald-600 dark:text-emerald-400">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                Atomic token number will be generated immediately. Database range locks prevent double-booking.
              </span>
            </div>
            <Badge variant="outline" className="border-emerald-500/40 text-emerald-500 font-mono">
              Walk-in Reception
            </Badge>
          </div>

          <DialogFooter className="pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={submitting || !selectedResourceId || !startTime || !customerName}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-medium"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Locking Slot & Booking...
                </>
              ) : (
                <>
                  <Hash className="w-4 h-4 mr-1.5" />
                  Confirm & Issue Token
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
