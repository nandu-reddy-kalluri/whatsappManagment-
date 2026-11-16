'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Plus,
  Search,
  CheckCircle2,
  Clock4,
  MoreVertical,
  Stethoscope,
  RefreshCw,
  Phone,
  MessageSquare,
  Building2,
  Send,
  Hash,
  LayoutGrid,
  List,
} from 'lucide-react';
import { WalkInModal, type ResourceItem } from '@/components/bookings/walk-in-modal';

interface BookingRecord {
  id: string;
  account_id: string;
  contact_id: string | null;
  resource_id: string;
  service_id: string | null;
  channel: 'whatsapp' | 'telegram' | 'web' | 'manual_reception';
  booking_date: string;
  start_time: string;
  end_time: string;
  token_number: number | null;
  status: 'pending' | 'confirmed' | 'in_progress' | 'completed' | 'cancelled' | 'no_show';
  customer_name: string;
  customer_phone: string;
  notes: string | null;
  metadata: Record<string, unknown>;
  resources?: {
    id: string;
    name: string;
    department: string | null;
    role_title: string | null;
  };
  services?: {
    id: string;
    title: string;
    duration_minutes: number;
    price: number;
  };
}

export default function BookingsPage() {
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    return new Date().toISOString().split('T')[0];
  });
  const [viewMode, setViewMode] = useState<'columns' | 'list'>('columns');
  const [departmentFilter, setDepartmentFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [resources, setResources] = useState<ResourceItem[]>([]);
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Walk-in modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [prefilledResourceId, setPrefilledResourceId] = useState<string>('');
  const [prefilledTime, setPrefilledTime] = useState<string>('');

  // Fetch doctors & services
  const fetchResources = useCallback(async () => {
    try {
      const res = await fetch('/api/resources');
      if (res.ok) {
        const data = await res.json();
        setResources(data.resources || []);
      }
    } catch (e) {
      console.error('Failed to load resources:', e);
    }
  }, []);

  // Fetch bookings for date
  const fetchBookings = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/bookings?startDate=${selectedDate}&endDate=${selectedDate}`);
      if (res.ok) {
        const data = await res.json();
        setBookings(data.bookings || []);
      }
    } catch {
      toast.error('Failed to load bookings');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [selectedDate]);

  useEffect(() => {
    fetchResources();
  }, [fetchResources]);

  useEffect(() => {
    fetchBookings();
  }, [fetchBookings]);

  // Handle status update
  const handleUpdateStatus = async (bookingId: string, newStatus: string) => {
    try {
      const res = await fetch(`/api/bookings/${bookingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      if (res.ok) {
        toast.success(`Booking status marked as ${newStatus}`);
        fetchBookings();
      } else {
        const err = await res.json();
        toast.error(err.error || 'Failed to update status');
      }
    } catch {
      toast.error('Network error updating status');
    }
  };

  // Date navigation helpers (Pure calendar date math immune to browser timezone shifts)
  const handlePrevDay = () => {
    const [y, m, d] = selectedDate.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d - 1));
    setSelectedDate(date.toISOString().split('T')[0]);
  };

  const handleNextDay = () => {
    const [y, m, d] = selectedDate.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d + 1));
    setSelectedDate(date.toISOString().split('T')[0]);
  };

  const handleToday = () => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    setSelectedDate(`${y}-${m}-${d}`);
  };

  const formattedDateHeader = useMemo(() => {
    const [y, m, d] = selectedDate.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    return date.toLocaleDateString('en-US', {
      timeZone: 'UTC',
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  }, [selectedDate]);

  // Unique departments for filter dropdown
  const departments = useMemo(() => {
    const depts = new Set<string>();
    resources.forEach((r) => {
      if (r.department) depts.add(r.department);
    });
    return Array.from(depts);
  }, [resources]);

  // Filtered resources
  const filteredResources = useMemo(() => {
    return resources.filter((r) => {
      if (departmentFilter !== 'all' && r.department !== departmentFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          r.name.toLowerCase().includes(q) ||
          (r.department && r.department.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [resources, departmentFilter, searchQuery]);

  // Filtered bookings
  const filteredBookings = useMemo(() => {
    return bookings.filter((b) => {
      if (departmentFilter !== 'all' && b.resources?.department !== departmentFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          b.customer_name.toLowerCase().includes(q) ||
          b.customer_phone.includes(q) ||
          (b.resources?.name && b.resources.name.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [bookings, departmentFilter, searchQuery]);

  // Metrics
  const metrics = useMemo(() => {
    const total = bookings.length;
    const confirmed = bookings.filter((b) => b.status === 'confirmed').length;
    const inProgress = bookings.filter((b) => b.status === 'in_progress').length;
    const completed = bookings.filter((b) => b.status === 'completed').length;
    const cancelled = bookings.filter((b) => b.status === 'cancelled').length;
    const whatsapp = bookings.filter((b) => b.channel === 'whatsapp').length;
    const walkin = bookings.filter((b) => b.channel === 'manual_reception').length;
    const tokens = bookings.filter((b) => typeof b.token_number === 'number').length;

    return { total, confirmed, inProgress, completed, cancelled, whatsapp, walkin, tokens };
  }, [bookings]);

  const openWalkInForSlot = (resId: string, time: string) => {
    setPrefilledResourceId(resId);
    setPrefilledTime(time);
    setModalOpen(true);
  };

  const getChannelBadge = (channel: string) => {
    switch (channel) {
      case 'whatsapp':
        return (
          <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-emerald-500/40 text-emerald-500 gap-1 bg-emerald-500/5">
            <MessageSquare className="w-2.5 h-2.5" /> WhatsApp
          </Badge>
        );
      case 'telegram':
        return (
          <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-blue-500/40 text-blue-500 gap-1 bg-blue-500/5">
            <Send className="w-2.5 h-2.5" /> Telegram
          </Badge>
        );
      case 'manual_reception':
        return (
          <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-purple-500/40 text-purple-500 gap-1 bg-purple-500/5">
            <Building2 className="w-2.5 h-2.5" /> Walk-in
          </Badge>
        );
      default:
        return (
          <Badge variant="outline" className="text-[10px] px-1.5 py-0">
            {channel}
          </Badge>
        );
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'confirmed':
        return <Badge className="bg-emerald-600/20 text-emerald-600 hover:bg-emerald-600/30 text-[10px]">Confirmed</Badge>;
      case 'in_progress':
        return <Badge className="bg-blue-600/20 text-blue-600 hover:bg-blue-600/30 text-[10px]">In Consultation</Badge>;
      case 'completed':
        return <Badge className="bg-zinc-600/20 text-zinc-400 hover:bg-zinc-600/30 text-[10px]">Completed</Badge>;
      case 'cancelled':
        return <Badge variant="destructive" className="text-[10px]">Cancelled</Badge>;
      case 'no_show':
        return <Badge variant="outline" className="text-amber-500 border-amber-500/40 text-[10px]">No Show</Badge>;
      default:
        return <Badge variant="outline" className="text-[10px]">{status}</Badge>;
    }
  };

  return (
    <div className="flex-1 space-y-6 p-4 md:p-8 pt-6">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-500">
              <CalendarIcon className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Universal Bookings & Calendar</h1>
              <p className="text-xs md:text-sm text-muted-foreground">
                Centralized OPD tokens, live doctor schedules, and cross-channel sync (WhatsApp + Reception).
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setRefreshing(true);
              fetchBookings();
            }}
            disabled={refreshing}
            className="gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </Button>

          <Button
            onClick={() => {
              setPrefilledResourceId('');
              setPrefilledTime('');
              setModalOpen(true);
            }}
            className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5 shadow-sm"
          >
            <Plus className="w-4 h-4" />
            Walk-in OPD / Book
          </Button>
        </div>
      </div>

      {/* Stats Summary Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
        <Card className="p-3 bg-card/60 backdrop-blur-sm">
          <div className="text-xs text-muted-foreground flex items-center justify-between">
            <span>Total Bookings</span>
            <CalendarIcon className="w-3.5 h-3.5 text-muted-foreground" />
          </div>
          <div className="text-2xl font-bold mt-1">{metrics.total}</div>
        </Card>

        <Card className="p-3 bg-card/60 backdrop-blur-sm">
          <div className="text-xs text-muted-foreground flex items-center justify-between">
            <span>OPD Tokens</span>
            <Hash className="w-3.5 h-3.5 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold mt-1 text-emerald-500">#{metrics.tokens}</div>
        </Card>

        <Card className="p-3 bg-card/60 backdrop-blur-sm">
          <div className="text-xs text-muted-foreground flex items-center justify-between">
            <span>Confirmed</span>
            <CheckCircle2 className="w-3.5 h-3.5 text-blue-500" />
          </div>
          <div className="text-2xl font-bold mt-1 text-blue-500">{metrics.confirmed}</div>
        </Card>

        <Card className="p-3 bg-card/60 backdrop-blur-sm">
          <div className="text-xs text-muted-foreground flex items-center justify-between">
            <span>In Consultation</span>
            <Clock4 className="w-3.5 h-3.5 text-amber-500" />
          </div>
          <div className="text-2xl font-bold mt-1 text-amber-500">{metrics.inProgress}</div>
        </Card>

        <Card className="p-3 bg-card/60 backdrop-blur-sm">
          <div className="text-xs text-muted-foreground flex items-center justify-between">
            <span>WhatsApp Channel</span>
            <MessageSquare className="w-3.5 h-3.5 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold mt-1 text-emerald-500">{metrics.whatsapp}</div>
        </Card>

        <Card className="p-3 bg-card/60 backdrop-blur-sm">
          <div className="text-xs text-muted-foreground flex items-center justify-between">
            <span>Walk-in Reception</span>
            <Building2 className="w-3.5 h-3.5 text-purple-500" />
          </div>
          <div className="text-2xl font-bold mt-1 text-purple-500">{metrics.walkin}</div>
        </Card>
      </div>

      {/* Date Navigation & Controls Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 p-3 bg-card rounded-xl border">
        {/* Date Navigator */}
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" className="h-8 w-8" onClick={handlePrevDay}>
            <ChevronLeft className="w-4 h-4" />
          </Button>

          <Button variant="outline" size="sm" className="h-8 text-xs font-semibold" onClick={handleToday}>
            Today
          </Button>

          <Button variant="outline" size="icon" className="h-8 w-8" onClick={handleNextDay}>
            <ChevronRight className="w-4 h-4" />
          </Button>

          <div className="flex items-center gap-2 ml-2">
            <Input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="h-8 text-xs w-36"
            />
            <span className="text-sm font-semibold text-foreground hidden sm:inline">
              {formattedDateHeader}
            </span>
          </div>
        </div>

        {/* Filters & View Switcher */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative w-44">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
            <Input
              placeholder="Search patient / doctor..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-8 pl-8 text-xs"
            />
          </div>

          <Select value={departmentFilter} onValueChange={(val) => setDepartmentFilter(val ?? 'all')}>
            <SelectTrigger className="h-8 text-xs w-36">
              <SelectValue placeholder="Department" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Departments</SelectItem>
              {departments.map((dept) => (
                <SelectItem key={dept} value={dept}>
                  {dept}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="flex items-center border rounded-lg p-0.5 bg-muted/40">
            <Button
              variant={viewMode === 'columns' ? 'secondary' : 'ghost'}
              size="sm"
              className="h-7 px-2 text-xs gap-1"
              onClick={() => setViewMode('columns')}
            >
              <LayoutGrid className="w-3 h-3" /> Doctor Board
            </Button>
            <Button
              variant={viewMode === 'list' ? 'secondary' : 'ghost'}
              size="sm"
              className="h-7 px-2 text-xs gap-1"
              onClick={() => setViewMode('list')}
            >
              <List className="w-3 h-3" /> List View
            </Button>
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      {loading ? (
        <div className="flex items-center justify-center p-16">
          <div className="text-center space-y-2">
            <RefreshCw className="w-8 h-8 animate-spin mx-auto text-emerald-500" />
            <p className="text-sm text-muted-foreground">Syncing live appointments...</p>
          </div>
        </div>
      ) : viewMode === 'columns' ? (
        /* Doctor Columns Board View */
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 items-start">
          {filteredResources.map((resource) => {
            const doctorBookings = filteredBookings.filter((b) => b.resource_id === resource.id);
            const activeCount = doctorBookings.filter((b) => b.status !== 'cancelled' && b.status !== 'no_show').length;

            return (
              <Card key={resource.id} className="flex flex-col overflow-hidden border shadow-sm">
                {/* Column Doctor Header */}
                <CardHeader className="p-3 bg-muted/40 border-b">
                  <div className="flex items-start justify-between">
                    <div>
                      <CardTitle className="text-sm font-semibold flex items-center gap-1.5">
                        <Stethoscope className="w-4 h-4 text-emerald-500" />
                        {resource.name}
                      </CardTitle>
                      <CardDescription className="text-xs text-muted-foreground">
                        {resource.department || resource.role_title || 'General Specialist'}
                      </CardDescription>
                    </div>
                    <Badge variant="secondary" className="text-xs font-mono">
                      {activeCount} Booked
                    </Badge>
                  </div>
                </CardHeader>

                {/* Column Bookings List */}
                <CardContent className="p-2 space-y-2 max-h-[600px] overflow-y-auto">
                  {doctorBookings.length === 0 ? (
                    <div className="text-center py-8 px-4 text-muted-foreground text-xs space-y-3">
                      <p>No appointments booked for this day.</p>
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-xs border-dashed text-emerald-600 dark:text-emerald-400 border-emerald-500/40 hover:bg-emerald-500/10"
                        onClick={() => openWalkInForSlot(resource.id, '10:00')}
                      >
                        <Plus className="w-3 h-3 mr-1" /> Add Walk-in
                      </Button>
                    </div>
                  ) : (
                    doctorBookings.map((b) => (
                      <div
                        key={b.id}
                        className={`p-3 rounded-lg border transition-all text-xs space-y-2 ${
                          b.status === 'in_progress'
                            ? 'bg-blue-500/10 border-blue-500/40 shadow-sm'
                            : b.status === 'completed'
                            ? 'bg-muted/40 opacity-70 border-border'
                            : b.status === 'cancelled'
                            ? 'bg-red-500/5 opacity-50 border-red-500/20 line-through'
                            : 'bg-card border-border hover:border-emerald-500/40'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5 font-mono font-semibold text-emerald-500">
                            <Clock className="w-3 h-3" />
                            <span>{b.start_time.slice(0, 5)} - {b.end_time.slice(0, 5)}</span>
                          </div>

                          <div className="flex items-center gap-1">
                            {b.token_number && (
                              <Badge variant="outline" className="text-[10px] font-mono border-emerald-500/40 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10">
                                Token #{b.token_number}
                              </Badge>
                            )}
                            {getChannelBadge(b.channel)}
                          </div>
                        </div>

                        <div className="space-y-0.5">
                          <div className="font-semibold text-sm text-foreground flex items-center justify-between">
                            <span>{b.customer_name}</span>
                            {getStatusBadge(b.status)}
                          </div>
                          <div className="text-muted-foreground flex items-center gap-1 text-[11px]">
                            <Phone className="w-3 h-3" />
                            <span>{b.customer_phone}</span>
                          </div>
                          {b.notes && (
                            <div className="text-muted-foreground/80 italic text-[11px] pt-1">
                              &ldquo;{b.notes}&rdquo;
                            </div>
                          )}
                        </div>

                        {/* Status Change Quick Actions */}
                        {b.status !== 'completed' && b.status !== 'cancelled' && (
                          <div className="flex items-center justify-between pt-1 border-t border-border/50">
                            {b.status === 'confirmed' ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-6 text-[11px] text-blue-500 hover:text-blue-600 hover:bg-blue-500/10 p-1"
                                onClick={() => handleUpdateStatus(b.id, 'in_progress')}
                              >
                                Call Patient (In Consultation)
                              </Button>
                            ) : (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-6 text-[11px] text-emerald-500 hover:text-emerald-600 hover:bg-emerald-500/10 p-1"
                                onClick={() => handleUpdateStatus(b.id, 'completed')}
                              >
                                Mark Completed
                              </Button>
                            )}

                            <DropdownMenu>
                              <DropdownMenuTrigger
                                render={
                                  <Button variant="ghost" size="icon" className="h-6 w-6">
                                    <MoreVertical className="w-3 h-3" />
                                  </Button>
                                }
                              />
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem onClick={() => handleUpdateStatus(b.id, 'confirmed')}>
                                  Mark Confirmed
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => handleUpdateStatus(b.id, 'in_progress')}>
                                  Mark In Consultation
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => handleUpdateStatus(b.id, 'completed')}>
                                  Mark Completed
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onClick={() => handleUpdateStatus(b.id, 'no_show')}>
                                  Mark No Show
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() => handleUpdateStatus(b.id, 'cancelled')}
                                  className="text-red-500"
                                >
                                  Cancel Appointment
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        )}
                      </div>
                    ))
                  )}

                  {/* Add Slot Button at bottom */}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full text-xs text-muted-foreground hover:text-foreground border border-dashed hover:border-emerald-500/50"
                    onClick={() => openWalkInForSlot(resource.id, '11:00')}
                  >
                    <Plus className="w-3 h-3 mr-1" /> Add Appointment
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      ) : (
        /* Tabular List View */
        <Card className="border">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-muted/50 border-b text-muted-foreground font-semibold">
                <tr>
                  <th className="p-3">Token</th>
                  <th className="p-3">Time</th>
                  <th className="p-3">Doctor</th>
                  <th className="p-3">Patient</th>
                  <th className="p-3">Channel</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Notes</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filteredBookings.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-muted-foreground">
                      No appointments matching current filters for this date.
                    </td>
                  </tr>
                ) : (
                  filteredBookings.map((b) => (
                    <tr key={b.id} className="hover:bg-muted/30">
                      <td className="p-3 font-mono font-bold text-emerald-500">
                        {b.token_number ? `#${b.token_number}` : '—'}
                      </td>
                      <td className="p-3 font-mono">
                        {b.start_time.slice(0, 5)} - {b.end_time.slice(0, 5)}
                      </td>
                      <td className="p-3">
                        <div className="font-medium text-foreground">{b.resources?.name}</div>
                        <div className="text-[11px] text-muted-foreground">{b.resources?.department}</div>
                      </td>
                      <td className="p-3">
                        <div className="font-semibold text-foreground">{b.customer_name}</div>
                        <div className="text-[11px] text-muted-foreground">{b.customer_phone}</div>
                      </td>
                      <td className="p-3">{getChannelBadge(b.channel)}</td>
                      <td className="p-3">{getStatusBadge(b.status)}</td>
                      <td className="p-3 max-w-[200px] truncate text-muted-foreground">
                        {b.notes || '—'}
                      </td>
                      <td className="p-3 text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button variant="ghost" size="icon" className="h-7 w-7">
                                <MoreVertical className="w-3.5 h-3.5" />
                              </Button>
                            }
                          />
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => handleUpdateStatus(b.id, 'in_progress')}>
                              Mark In Consultation
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => handleUpdateStatus(b.id, 'completed')}>
                              Mark Completed
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => handleUpdateStatus(b.id, 'no_show')}>
                              Mark No Show
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              onClick={() => handleUpdateStatus(b.id, 'cancelled')}
                              className="text-red-500"
                            >
                              Cancel Appointment
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Walk-in Booking Modal */}
      <WalkInModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        onBookingCreated={fetchBookings}
        initialResourceId={prefilledResourceId}
        initialDate={selectedDate}
        initialTime={prefilledTime}
      />
    </div>
  );
}
