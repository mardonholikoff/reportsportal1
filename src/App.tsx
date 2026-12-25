/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useAuth } from './hooks/useAuth';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  storageService,
  getDeletedClientIds,
  markClientAsDeleted,
  getDeletedWarehouseIds,
  markWarehouseProductAsDeleted,
  getDeletedZakupIds,
  getDeletedPlanIds,
  getPlanDateKey,
  getClosedDateKey,
  resolvePlanEditContext,
} from './services/storage';
import {
  Client,
  SummaryStats,
  DailyPlanItem,
  PlanActionType,
  FinancialMethodType,
  FinancialPaymentSplit,
  ProductItem,
  WarehouseProduct,
  WarehouseZakupIntake,
  DeliveryPaymentInfo,
  SystemLog,
  SystemLogMonthlyArchiveRecord,
  SystemLogPeriodArchive,
  MonthlyPlan,
  MonthlyPlanTarget,
  MonthlyPlanDecadeTargets,
  MonthlyPlanClientItem,
  MonthlyProductPlanClientItem,
  ClientReminder,
  AgentMonthlyPlanPermission,
  ManagedUserProfile,
  UserDeviceSession,
} from './types';
import { mergeManagedProfilesLists } from './utils/authCrypto';
import {
  normalizeDeviceSessionUsername,
  mergeDeviceSessionsLists,
} from './utils/deviceSessions';
import { LoginView } from './components/LoginView';
import { Navbar } from './components/Navbar';
import { StatsCards } from './components/StatsCards';
import { ClientTable } from './components/ClientTable';
import { ClientFormModal } from './components/ClientFormModal';
import { ClientDetailModal } from './components/ClientDetailModal';
import { QuickPaymentModal } from './components/QuickPaymentModal';
import { FirebaseSyncModal } from './components/FirebaseSyncModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { guardOfflineMutation, isOfflineNow, OFFLINE_READ_ONLY_MESSAGE } from './utils/offlineGuard';
import { CreateDailyPlanModal, PlanSelectionItem } from './components/CreateDailyPlanModal';
import { ExecutePlanModal } from './components/ExecutePlanModal';
import { AgentDailyPlanTable } from './components/AgentDailyPlanTable';
import { RejaYukXatiSection } from './components/RejaYukXatiSection';
import { AdminAgentPlansTable } from './components/AdminAgentPlansTable';
import { AdminDashboardAnalytics } from './components/AdminDashboardAnalytics';
import { AdminSystemLogsTable } from './components/AdminSystemLogsTable';
import { AdminProfilesSection } from './components/AdminProfilesSection';
import { WarehouseIntakeModal } from './components/WarehouseIntakeModal';
import { WarehouseInventoryModal } from './components/WarehouseInventoryModal';
import { WarehouseInflowsModal } from './components/WarehouseInflowsModal';
import { BulkEditClientsModal } from './components/BulkEditClientsModal';
import { AgentWarehouseTable } from './components/AgentWarehouseTable';
import { MonthlyPlanProgressCard } from './components/MonthlyPlanProgressCard';
import { CreateMonthlyPlanModal } from './components/CreateMonthlyPlanModal';
import { MonthlyProductPlanProgressCard } from './components/MonthlyProductPlanProgressCard';
import { CreateMonthlyProductPlanModal } from './components/CreateMonthlyProductPlanModal';
import { AddWarehouseDebtModal } from './components/AddWarehouseDebtModal';
import { AgentRemindersSection } from './components/AgentRemindersSection';
import { AdminExcelComparisonSection } from './components/AdminExcelComparisonSection';
import { UserDevicesModal } from './components/UserDevicesModal';
import { ExportVariantModal } from './components/ExportVariantModal';
import {
  addSystemLog,
  getLocalSystemLogs,
  saveLocalSystemLogs,
  deleteLocalSystemLogs,
  deleteSystemLogsFromFirestore,
  saveArchiveRecord,
  savePeriodArchive,
  subscribeToFirestoreData,
  pullAllFromFirestoreServer,
  bootstrapFirestoreData,
  syncClientToFirestore,
  syncClientsBulkToFirestore,
  deleteClientFromFirestore,
  syncPlanToFirestore,
  syncPlansBulkToFirestore,
  deletePlanFromFirestore,
  syncWarehouseProductToFirestore,
  syncWarehouseProductsBulkToFirestore,
  deleteWarehouseProductFromFirestore,
  syncZakupIntakeToFirestore,
  deleteZakupIntakeFromFirestore,
  syncMonthlyPlanToFirestore,
  deleteMonthlyPlanFromFirestore,
  syncAgentMonthlyPlanPermissionToFirestore,
  syncManagedProfilesToFirestore,
  isFirestoreQuotaLimited,
  getClientIpAddress,
  getClientDeviceMetaSync,
  recordDeviceLoginSession,
  touchDeviceHeartbeatSession,
  recordDeviceLogoutSession,
  revokeRemoteDeviceSession,
  syncDeviceSessionsToFirestore,
  forceCloudSyncNow,
} from './services/firebase';
import { formatDateDMY, formatMoney, formatNumber } from './utils/format';
import { ImportedClientPayload } from './components/ExcelClientImporter';
import { ImportedWarehouseProductPayload } from './components/ExcelWarehouseImporter';
import {
  CheckCircle2,
  Plus,
  ChevronDown,
  ChevronUp,
  BarChart3,
  CalendarCheck,
  PackagePlus,
  Package,
  Warehouse,
  Users,
  ShieldAlert,
  FileSpreadsheet,
  BellRing,
  Target,
  TrendingUp,
  Calendar,
  Activity,
  Lock,
  Unlock,
  Trash2,
  AlertTriangle,
  Eye,
  EyeOff,
  UserCog,
} from 'lucide-react';

export default function App() {
  const {
    user,
    isAuthenticated,
    isLoading,
    error,
    authNotice,
    clearAuthNotice,
    enforceActiveSessionWithProfiles,
    login,
    logout,
  } = useAuth();
  const isOnline = useOnlineStatus();

  // Agent active navigation tab
  const [agentActiveTab, setAgentActiveTab] = useState<
    'reja' | 'eslatmalar' | 'mijozlar' | 'ombor' | 'amallar' | 'oylik_reja'
  >('reja');

  // Admin active navigation tab
  const [adminActiveTab, setAdminActiveTab] = useState<
    | 'oylik_reja'
    | 'mijozlar'
    | 'tahlil'
    | 'rejalar'
    | 'eslatmalar'
    | 'taqqoslash'
    | 'loglar'
    | 'profillar'
  >('oylik_reja');

  // System audit logs state (adminc1 va adminlar nazorati)
  const [systemLogs, setSystemLogs] = useState<SystemLog[]>(() => getLocalSystemLogs());
  const [managedProfiles, setManagedProfiles] = useState<ManagedUserProfile[]>(() =>
    storageService.getManagedProfiles()
  );
  const [deviceSessions, setDeviceSessions] = useState<UserDeviceSession[]>(() =>
    storageService.getDeviceSessions()
  );
  const [isDevicesModalOpen, setIsDevicesModalOpen] = useState(false);

  // Clients state
  const [clients, setClients] = useState<Client[]>(() => storageService.getClients());
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(0);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

  // Daily plans state (Barcha agentlar tuzgan rejalar o'zaro umumiy ko'rinadi)
  const [dailyPlans, setDailyPlans] = useState<DailyPlanItem[]>(() =>
    storageService.getActive24hPlans()
  );

  // Expandable sections state
  const [isAdminMonthlyCreateOpen, setIsAdminMonthlyCreateOpen] = useState(false);
  const [isAdminMonthlyIndicatorOpen, setIsAdminMonthlyIndicatorOpen] = useState(true);
  const [isDebtIndicatorOpen, setIsDebtIndicatorOpen] = useState(false);
  const [isProductIndicatorOpen, setIsProductIndicatorOpen] = useState(false);
  const [isAgentWarehouseOpen, setIsAgentWarehouseOpen] = useState(false);

  // Modals state
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [clientFormInitialMode, setClientFormInitialMode] = useState<'single' | 'excel'>('single');
  const [editingClient, setEditingClient] = useState<Client | null>(null);

  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [selectedClient, setSelectedClient] = useState<Client | null>(null);

  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [paymentClient, setPaymentClient] = useState<Client | null>(null);

  const [isFirebaseModalOpen, setIsFirebaseModalOpen] = useState(false);
  const [monthlyPlanToDelete, setMonthlyPlanToDelete] = useState<MonthlyPlan | null>(null);
  const [isDeletingMonthlyPlan, setIsDeletingMonthlyPlan] = useState(false);

  // Agent Daily Plan Modals
  const [isCreatePlanOpen, setIsCreatePlanOpen] = useState(false);
  const [executingPlanItem, setExecutingPlanItem] = useState<DailyPlanItem | null>(null);
  const [executingPlanEditSoldMode, setExecutingPlanEditSoldMode] = useState(false);
  const [executingPlanEditFinancialMode, setExecutingPlanEditFinancialMode] = useState(false);
  const [planNavigationTarget, setPlanNavigationTarget] = useState<{
    clientId: string;
    clientName: string;
    planId?: string;
    planDate: string;
    timestamp: number;
  } | null>(null);

  // Warehouse state (Ombor zaxirasi)
  const [warehouseProducts, setWarehouseProducts] = useState<WarehouseProduct[]>(() =>
    storageService.getWarehouseProducts()
  );
  const [zakupIntakes, setZakupIntakes] = useState<WarehouseZakupIntake[]>(() =>
    storageService.getZakupIntakes()
  );
  const [isWarehouseModalOpen, setIsWarehouseModalOpen] = useState(false);
  const [editingWarehouseProduct, setEditingWarehouseProduct] = useState<WarehouseProduct | null>(
    null
  );
  const [isWarehouseInventoryModalOpen, setIsWarehouseInventoryModalOpen] = useState(false);
  const [returnToWarehouseInventory, setReturnToWarehouseInventory] = useState(false);
  const [isWarehouseInflowsModalOpen, setIsWarehouseInflowsModalOpen] = useState(false);
  const [isBulkEditClientsOpen, setIsBulkEditClientsOpen] = useState(false);

  // Monthly Plans state (1 oylik qarz undirish va 1 oylik mahsulot berish rejalari)
  const [monthlyPlans, setMonthlyPlans] = useState<MonthlyPlan[]>(() =>
    storageService.getMonthlyPlans()
  );
  const [agentMonthlyPlanPermission, setAgentMonthlyPlanPermission] =
    useState<AgentMonthlyPlanPermission>(() => storageService.getAgentMonthlyPlanPermission());
  const [isCreateMonthlyPlanOpen, setIsCreateMonthlyPlanOpen] = useState(false);
  const [isCreateNewMonthlyDebtMode, setIsCreateNewMonthlyDebtMode] = useState(false);
  const [isCreateMonthlyProductPlanOpen, setIsCreateMonthlyProductPlanOpen] = useState(false);
  const [isCreateNewMonthlyProductMode, setIsCreateNewMonthlyProductMode] = useState(false);

  // Add warehouse debt modal state
  const [isAddWarehouseDebtOpen, setIsAddWarehouseDebtOpen] = useState(false);

  // Immediately lock down edit/create modals whenever the app goes offline
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.body.classList.toggle('app-offline-readonly', !isOnline);
    }
    if (!isOnline) {
      setIsFormModalOpen(false);
      setEditingClient(null);
      setIsPaymentModalOpen(false);
      setPaymentClient(null);
      setIsAddWarehouseDebtOpen(false);
      setWarehouseDebtClient(null);
      setIsCreateMonthlyPlanOpen(false);
      setIsCreateMonthlyProductPlanOpen(false);
      setIsCreatePlanOpen(false);
      setExecutingPlanItem(null);
      setExecutingPlanEditSoldMode(false);
      setExecutingPlanEditFinancialMode(false);
      setIsWarehouseModalOpen(false);
      setEditingWarehouseProduct(null);
      setMonthlyPlanToDelete(null);
    }
  }, [isOnline]);
  const [warehouseDebtClient, setWarehouseDebtClient] = useState<Client | null>(null);

  // Toast feedback
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  }, []);

  const isAdmin = user?.role === 'admin';
  const isAgent = user?.role === 'agent';
  const canManageMonthlyPlans = isAdmin || agentMonthlyPlanPermission.enabled;

  // Admin toggle: Agentlarga 1 oylik qarz undirish va mahsulot berish rejasini tuzish ruxsatini ochish / o'chirish
  const handleToggleAgentMonthlyPlanPermission = () => {
    if (!isAdmin) return;
    if (guardOfflineMutation("Agent ruxsatini o'zgartirish")) return;
    const currentUsername = user?.username || 'adminc';
    const nextEnabled = !agentMonthlyPlanPermission.enabled;
    const nextPerm: AgentMonthlyPlanPermission = {
      enabled: nextEnabled,
      updatedAt: new Date().toISOString(),
      updatedBy: currentUsername,
    };
    storageService.saveAgentMonthlyPlanPermission(nextPerm);
    setAgentMonthlyPlanPermission(nextPerm);
    syncAgentMonthlyPlanPermissionToFirestore(nextPerm);
    addSystemLog({
      userId: currentUsername,
      userRole: 'admin',
      actionType: 'reja_tuzish',
      actionTitle: nextEnabled
        ? `Agentlarga 1 oylik reja tuzish ruxsati OCHILDI (@${currentUsername})`
        : `Agentlarga 1 oylik reja tuzish ruxsati O'CHIRILDI (@${currentUsername})`,
      details: nextEnabled
        ? "Admin tomonidan agentlarga 1 oylik qarzdorlik va mahsulot berish rejasini tuzish/tahrirlash imkoni yoqildi."
        : "Admin tomonidan agentlarga 1 oylik qarzdorlik va mahsulot berish rejasini tuzish/tahrirlash imkoni o'chirildi.",
      metadata: {
        agentMonthlyPlanEnabled: nextEnabled,
      },
    });
    showToast(
      nextEnabled
        ? "Agentlarga 1 oylik qarz va mahsulot rejasi tuzish ruxsati OCHILDI!"
        : "Agentlarga 1 oylik qarz va mahsulot rejasi tuzish ruxsati O'CHIRILDI!"
    );
  };

  // Active monthly debt collection plan for tracker
  const activeMonthlyPlan = useMemo(() => {
    const plan = storageService.getActiveMonthlyPlan(isAgent ? user?.username : undefined);
    return plan ? { ...plan } : null;
  }, [monthlyPlans, isAgent, user]);

  // Active monthly product delivery plan for tracker (1 oylik qarz undiruv ostidagi yangi turdagi reja)
  const activeMonthlyProductPlan = useMemo(() => {
    const plan = storageService.getActiveMonthlyProductPlan(isAgent ? user?.username : undefined);
    return plan ? { ...plan } : null;
  }, [monthlyPlans, isAgent, user]);

  // Live indicator calculations for Admin & Agent (updates immediately whenever clients pay or receive products)
  const adminMonthlyIndicator = useMemo(() => {
    return {
      debt: activeMonthlyPlan ? storageService.calculateMonthlyPlanProgress(activeMonthlyPlan) : null,
      product: activeMonthlyProductPlan
        ? storageService.calculateMonthlyProductPlanProgress(activeMonthlyProductPlan)
        : null,
    };
  }, [activeMonthlyPlan, activeMonthlyProductPlan, clients, dailyPlans]);

  // Handle Save Warehouse Debt for client (adminc and adminc1)
  const handleSaveWarehouseDebt = (
    clientId: string,
    amount: number,
    currency: string,
    note?: string
  ) => {
    if (guardOfflineMutation("Ombor qarzdorligi qo'shish")) return;
    const currentUsername = user?.username || 'adminc';
    const client = clients.find((c) => c.id === clientId);
    if (!client) return;

    const oldDebt = client.currentDebt || 0;
    const oldAdvance = client.currentAdvance || 0;
    const nextNet = Math.round((oldDebt - oldAdvance + amount) * 100) / 100;
    const newDebt = nextNet >= 0 ? nextNet : 0;
    const newAdvance = nextNet < 0 ? Math.round(Math.abs(nextNet) * 100) / 100 : 0;
    const nowStr = new Date().toISOString();
    const clientLogs = [...(client.logs || [])];

    const logDetail = `${currentUsername} tomonidan ombordagi mahsulotlar hisobidan qarzdorlik qo'shildi: ${new Intl.NumberFormat('uz-UZ').format(amount)} ${currency}.${note ? ' Izoh: ' + note : ''}`;

    clientLogs.unshift({
      id: `log_${Date.now()}_whdebt`,
      clientId: client.id,
      author: currentUsername,
      timestamp: nowStr,
      type: 'product_added',
      title: `Ombordagi qarzdorlik qo'shildi (${currency})`,
      details: logDetail,
      amountChanged: amount,
    });

    const updatedClient = storageService.updateClient(client.id, {
      currentDebt: newDebt,
      currentAdvance: newAdvance,
      logs: clientLogs,
      updatedAt: nowStr,
    });

    if (updatedClient) {
      setClients(storageService.getClients());
      syncClientToFirestore(updatedClient);
      addSystemLog({
        userId: currentUsername,
        userRole: 'admin',
        actionType: 'ombor_kirimi',
        actionTitle: `Ombordagi qarzdorlik qo'shildi: ${client.name}`,
        details: `${new Intl.NumberFormat('uz-UZ').format(amount)} ${currency} qarz kiritildi. Mijoz: ${client.name}`,
        metadata: {
          clientId: client.id,
          amount,
          currency,
          previousDebt: oldDebt,
          newDebt,
        },
      });
      showToast(`Mijozga ${new Intl.NumberFormat('uz-UZ').format(amount)} ${currency} ombor qarzdorligi qo'shildi!`);
    }
  };

  // Handle Save or Edit 1-Month Debt Collection Plan
  const handleSaveMonthlyPlan = (
    targets: MonthlyPlanTarget[],
    decadeTargets: MonthlyPlanDecadeTargets,
    clientPlans: MonthlyPlanClientItem[],
    startDate: string,
    endDate: string,
    notes?: string,
    editReason?: string
  ) => {
    if (!canManageMonthlyPlans) return;
    if (guardOfflineMutation('1 oylik qarz rejasini saqlash')) return;
    const currentUsername = user?.username || 'adminc';
    const isEditingActive = Boolean(
      !isCreateNewMonthlyDebtMode &&
        activeMonthlyPlan &&
        activeMonthlyPlan.status === 'active'
    );

    if (isEditingActive && activeMonthlyPlan) {
      const updatedPlan = storageService.updateMonthlyPlan(activeMonthlyPlan.id, {
        targets,
        decadeTargets,
        clientPlans,
        startDate,
        endDate,
        notes,
        editedBy: currentUsername,
        editReason: editReason || "Reja ma'lumotlari tahrirlandi",
      });

      if (updatedPlan) {
        setMonthlyPlans(storageService.getMonthlyPlans());
        syncMonthlyPlanToFirestore(updatedPlan);
        addSystemLog({
          userId: currentUsername,
          userRole: user?.role || 'agent',
          actionType: 'reja_tuzish',
          actionTitle: `1 oylik qarz undirish rejasi tahrirlandi (@${currentUsername})`,
          details: `Sabab/Izoh: "${editReason}". Muddat: ${startDate} dan ${endDate} gacha. Mijozlar soni: ${clientPlans.length} ta. Umumiy: ${targets.map((t) => `${new Intl.NumberFormat('uz-UZ').format(t.targetAmount)} ${t.currency}`).join(', ')}. 10 kunliklar: 1-chi=${new Intl.NumberFormat('uz-UZ').format(decadeTargets.decade1)} USD, 2-chi=${new Intl.NumberFormat('uz-UZ').format(decadeTargets.decade2)} USD, 3-chi=${new Intl.NumberFormat('uz-UZ').format(decadeTargets.decade3)} USD.`,
          metadata: {
            planId: updatedPlan.id,
            targets,
            decadeTargets,
            clientsCount: clientPlans.length,
            startDate,
            endDate,
            editReason,
          },
        });
        showToast("Mavjud 1 oylik reja muvaffaqiyatli tahrirlandi va xronologiyaga yozildi!");
      }
      return;
    }

    const prevActiveDebtId =
      activeMonthlyPlan && activeMonthlyPlan.status === 'active' ? activeMonthlyPlan.id : null;
    const newPlan = storageService.addMonthlyPlan({
      agentUsername: currentUsername,
      targets,
      decadeTargets,
      clientPlans,
      startDate,
      endDate,
      createdBy: currentUsername,
      notes,
      status: 'active',
    });
    const allAfterAdd = storageService.getMonthlyPlans();
    setMonthlyPlans(allAfterAdd);
    syncMonthlyPlanToFirestore(newPlan);
    if (prevActiveDebtId) {
      const demoted = allAfterAdd.find((p) => p.id === prevActiveDebtId);
      if (demoted) syncMonthlyPlanToFirestore(demoted);
    }
    addSystemLog({
      userId: currentUsername,
      userRole: user?.role || 'agent',
      actionType: 'reja_tuzish',
      actionTitle: `1 oylik qarz undirish rejasi tuzildi (@${currentUsername})`,
      details: `Muddat: ${startDate} dan ${endDate} gacha. Mijozlar soni: ${clientPlans.length} ta. Umumiy maqsad: ${targets.map((t) => `${new Intl.NumberFormat('uz-UZ').format(t.targetAmount)} ${t.currency}`).join(', ')}. 10 kunliklar: 1-chi=${new Intl.NumberFormat('uz-UZ').format(decadeTargets.decade1)} USD, 2-chi=${new Intl.NumberFormat('uz-UZ').format(decadeTargets.decade2)} USD, 3-chi=${new Intl.NumberFormat('uz-UZ').format(decadeTargets.decade3)} USD.`,
      metadata: {
        planId: newPlan.id,
        targets,
        decadeTargets,
        clientsCount: clientPlans.length,
        startDate,
        endDate,
      },
    });
    showToast("1 oylik qarz undirish rejasi muvaffaqiyatli saqlandi!");
  };

  // Handle Save or Edit 1-Month Product Delivery Plan (1 oylik mahsulot berish rejasi)
  const handleSaveMonthlyProductPlan = (
    targets: MonthlyPlanTarget[],
    decadeTargets: MonthlyPlanDecadeTargets,
    productClientPlans: MonthlyProductPlanClientItem[],
    startDate: string,
    endDate: string,
    notes?: string,
    editReason?: string
  ) => {
    if (!canManageMonthlyPlans) return;
    if (guardOfflineMutation('1 oylik mahsulot rejasini saqlash')) return;
    const currentUsername = user?.username || 'adminc';
    const isEditingActive = Boolean(
      !isCreateNewMonthlyProductMode &&
        activeMonthlyProductPlan &&
        activeMonthlyProductPlan.status === 'active'
    );

    if (isEditingActive && activeMonthlyProductPlan) {
      const updatedPlan = storageService.updateMonthlyProductPlan(activeMonthlyProductPlan.id, {
        targets,
        decadeTargets,
        productClientPlans,
        startDate,
        endDate,
        notes,
        editedBy: currentUsername,
        editReason: editReason || "Mahsulot rejasi tahrirlandi",
      });

      if (updatedPlan) {
        setMonthlyPlans(storageService.getMonthlyPlans());
        setIsAdminMonthlyIndicatorOpen(true);
        syncMonthlyPlanToFirestore(updatedPlan);
        addSystemLog({
          userId: currentUsername,
          userRole: user?.role || 'agent',
          actionType: 'reja_tuzish',
          actionTitle: `1 oylik mahsulot berish rejasi tahrirlandi (@${currentUsername})`,
          details: `Sabab/Izoh: "${editReason}". Muddat: ${startDate} — ${endDate}. Mijozlar soni: ${productClientPlans.length} ta. Umumiy reja: ${new Intl.NumberFormat('uz-UZ').format(targets[0]?.targetAmount || 0)}.`,
          metadata: {
            planId: updatedPlan.id,
            planType: 'product_delivery',
            targets,
            decadeTargets,
            clientsCount: productClientPlans.length,
            startDate,
            endDate,
            editReason,
          },
        });
        showToast("Mavjud 1 oylik mahsulot berish rejasi tahrirlandi va xronologiyaga yozildi!");
      }
      return;
    }

    const prevActiveProdId =
      activeMonthlyProductPlan && activeMonthlyProductPlan.status === 'active'
        ? activeMonthlyProductPlan.id
        : null;
    const newPlan = storageService.addMonthlyProductPlan({
      agentUsername: currentUsername,
      targets,
      decadeTargets,
      productClientPlans,
      startDate,
      endDate,
      createdBy: currentUsername,
      notes,
    });
    const allAfterProdAdd = storageService.getMonthlyPlans();
    setMonthlyPlans(allAfterProdAdd);
    setIsAdminMonthlyIndicatorOpen(true);
    syncMonthlyPlanToFirestore(newPlan);
    if (prevActiveProdId) {
      const demotedProd = allAfterProdAdd.find((p) => p.id === prevActiveProdId);
      if (demotedProd) syncMonthlyPlanToFirestore(demotedProd);
    }
    addSystemLog({
      userId: currentUsername,
      userRole: user?.role || 'agent',
      actionType: 'reja_tuzish',
      actionTitle: `1 oylik mahsulot berish rejasi tuzildi (@${currentUsername})`,
      details: `Muddat: ${startDate} — ${endDate}. Mijozlar soni: ${productClientPlans.length} ta. Umumiy maqsad: ${new Intl.NumberFormat('uz-UZ').format(targets[0]?.targetAmount || 0)}.`,
      metadata: {
        planId: newPlan.id,
        planType: 'product_delivery',
        targets,
        decadeTargets,
        clientsCount: productClientPlans.length,
        startDate,
        endDate,
      },
    });
    showToast("1 oylik mahsulot berish rejasi muvaffaqiyatli saqlandi!");
  };

  // Admin: Permanently delete a 1-month debt collection or product delivery plan (indicator-only; never touches clients/payments/warehouse)
  const handleConfirmDeleteMonthlyPlan = async () => {
    if (!monthlyPlanToDelete) return;
    if (guardOfflineMutation("1 oylik rejani o'chirish")) return;
    const currentUsername = user?.username || 'adminc';
    const canDeleteMonthly =
      user?.role === 'admin' || currentUsername === 'adminc' || currentUsername === 'adminc1';
    if (!canDeleteMonthly) {
      showToast("Faqat adminlar 1 oylik rejani o'chira oladi!");
      setMonthlyPlanToDelete(null);
      return;
    }

    const target = monthlyPlanToDelete;
    const isProduct = target.planType === 'product_delivery';
    const planTitle = isProduct
      ? '1 oylik mahsulot berish rejasi'
      : '1 oylik qarz undirish rejasi';

    setIsDeletingMonthlyPlan(true);
    try {
      storageService.deleteMonthlyPlan(target.id);
      setMonthlyPlans([...storageService.getMonthlyPlans()]);
      await deleteMonthlyPlanFromFirestore(target.id);

      addSystemLog({
        userId: currentUsername,
        userRole: 'admin',
        actionType: 'reja_ochirish',
        actionTitle: `${planTitle} bazadan butunlay o'chirildi (@${currentUsername})`,
        details: `Muddat: ${target.startDate} — ${target.endDate}. Ushbu reja faqat indikator bo'lib, bazadagi mijozlar, tushumlar va mahsulotlarga ta'sir qilmasdan o'chirildi.`,
        metadata: {
          planId: target.id,
          planType: target.planType || 'debt_collection',
          startDate: target.startDate,
          endDate: target.endDate,
        },
      });
      showToast(`${planTitle} bazadan butunlay o'chirildi!`);
    } catch (err) {
      console.error('Failed to delete monthly plan:', err);
      showToast("Rejani o'chirishda xatolik yuz berdi.");
    } finally {
      setIsDeletingMonthlyPlan(false);
      setMonthlyPlanToDelete(null);
    }
  };

  // Save Warehouse Intake Product
  const handleSaveWarehouseProduct = (
    data: Omit<WarehouseProduct, 'id' | 'createdAt'>
  ) => {
    if (guardOfflineMutation("Omborga mahsulot qo'shish")) return;
    const currentUsername = user?.username || 'adminc';
    const saved = storageService.addWarehouseProduct(data);
    setWarehouseProducts(storageService.getWarehouseProducts());
    syncWarehouseProductToFirestore(saved);
    addSystemLog({
      userId: currentUsername,
      userRole: user?.role || 'admin',
      actionType: 'ombor_kirimi',
      actionTitle: `Omborga yangi mahsulot kiritildi: ${saved.brand} - ${saved.name}`,
      details: `${saved.intakeQuantity} ${saved.intakeUnitType === 'package' ? saved.packageUnitName : saved.pieceUnitName} (${saved.totalSum?.toLocaleString('uz-UZ') || 0} USD). Marka: ${saved.mark1 || ''}`,
    });
    showToast(
      `"${saved.brand} - ${saved.name}" omborga muvaffaqiyatli kiritildi! (${saved.intakeQuantity} ${saved.intakeUnitType === 'package' ? saved.packageUnitName : saved.pieceUnitName})`
    );
  };

  // Bulk Import Warehouse Products from Excel (.xlsx)
  const handleBulkImportWarehouseProducts = async (
    productsData: ImportedWarehouseProductPayload[]
  ) => {
    if (guardOfflineMutation('Ombor mahsulotlarini Excel import qilish')) return;
    const currentUsername = user?.username || 'adminc';
    if (user?.role !== 'admin' && currentUsername !== 'adminc' && currentUsername !== 'adminc1') {
      showToast("Faqat adminlar omborga Excel (.xlsx) orqali mahsulot yuklash huquqiga ega!");
      return;
    }
    if (!productsData || productsData.length === 0) return;

    const createdProducts = storageService.addWarehouseProductsBulk(productsData);
    setWarehouseProducts(storageService.getWarehouseProducts());
    await syncWarehouseProductsBulkToFirestore(createdProducts);

    const totalPiecesImported = createdProducts.reduce((sum, p) => sum + (p.totalPieces || 0), 0);
    const totalSumImported = createdProducts.reduce((sum, p) => sum + (p.totalSum || 0), 0);

    addSystemLog({
      userId: currentUsername,
      userRole: 'admin',
      actionType: 'ombor_kirimi',
      actionTitle: `Excel (.xlsx) fayldan omborga ${createdProducts.length} xil mahsulot yuklandi`,
      details: `Jami yuklangan: ${createdProducts.length} xil mahsulot (${totalPiecesImported.toLocaleString('uz-UZ')} dona, ${totalSumImported.toLocaleString('uz-UZ')} USD). Mahsulotlar: ${createdProducts
        .slice(0, 8)
        .map((p) => `${p.brand} - ${p.name}`)
        .join(', ')}${createdProducts.length > 8 ? '...' : ''}`,
    });

    if (isFirestoreQuotaLimited()) {
      showToast(
        `${createdProducts.length} xil mahsulot serverga yuklandi, ammo Firebase kunlik bepul limiti to'lgani uchun boshqa qurilmalar faqat shu manzil orqali ko'ra oladi.`
      );
    } else {
      showToast(
        `Excel (.xlsx) fayldan ${createdProducts.length} xil mahsulot (${totalPiecesImported.toLocaleString('uz-UZ')} dona) omborga muvaffaqiyatli yuklandi!`
      );
    }
  };

  // Update Existing Warehouse Product (Faqat adminlar uchun)
  const handleUpdateWarehouseProduct = (
    id: string,
    data: Omit<WarehouseProduct, 'id' | 'createdAt'>
  ) => {
    if (guardOfflineMutation('Ombor mahsulotini tahrirlash')) return;
    const currentUsername = user?.username || 'adminc';
    if (user?.role !== 'admin' && currentUsername !== 'adminc' && currentUsername !== 'adminc1') {
      showToast("Faqat adminlar ombordagi mahsulotlarni tahrirlash huquqiga ega!");
      return;
    }

    const updated = storageService.updateWarehouseProduct(id, data, currentUsername);
    if (!updated) return;

    setWarehouseProducts(storageService.getWarehouseProducts());
    syncWarehouseProductToFirestore(updated);

    addSystemLog({
      userId: currentUsername,
      userRole: 'admin',
      actionType: 'ombor_kirimi',
      actionTitle: `Ombor mahsuloti tahrirlandi: ${updated.brand} - ${updated.name}`,
      details: `Qoldiq: ${updated.totalPieces} dona (${updated.totalVolume} ${updated.baseUnit}). Eng kam sotilish narxi: ${updated.minSellingPrice || updated.price || 0} USD. Marka: ${updated.mark1 || ''}`,
      metadata: {
        productId: updated.id,
      },
    });

    showToast(
      `"${updated.brand} - ${updated.name}" ma'lumotlari ombor zaxirasida muvaffaqiyatli yangilandi!`
    );
    setEditingWarehouseProduct(null);
  };

  // Delete Warehouse Product
  const handleDeleteWarehouseProduct = async (id: string) => {
    if (guardOfflineMutation("Ombor mahsulotini o'chirish")) return;
    const currentUsername = user?.username || 'adminc';
    const target = warehouseProducts.find((w) => w.id === id);

    // 1. Immediately blacklist warehouse product ID & remove from local storage
    markWarehouseProductAsDeleted(id);
    storageService.deleteWarehouseProduct(id);

    // 2. Update React state immediately across all views
    setWarehouseProducts(storageService.getWarehouseProducts());

    // 3. Delete document from Firestore warehouseProducts collection
    await deleteWarehouseProductFromFirestore(id);

    // 4. Record audit log with deletedWarehouseId metadata so all sessions also purge immediately
    addSystemLog({
      userId: currentUsername,
      userRole: user?.role || 'admin',
      actionType: 'ombor_ochirish',
      actionTitle: `Ombor mahsuloti butun bazadan o'chirildi: ${target ? `${target.brand} - ${target.name}` : id}`,
      details: target ? `${target.brand} - ${target.name} (ID: ${id})` : `ID: ${id}`,
      metadata: {
        productId: id,
        deletedWarehouseId: id,
      },
    });
    showToast(
      target
        ? `"${target.brand} - ${target.name}" ombor zaxirasidan va butun bazadan to'liq o'chirildi.`
        : "Mahsulot ombor zaxirasidan va butun bazadan to'liq o'chirildi."
    );
  };

  // Delete Zakup Intake (alohida zakup bazasidan)
  const handleDeleteZakupIntake = async (id: string) => {
    if (guardOfflineMutation("Zakup yozuvini o'chirish")) return;
    const currentUsername = user?.username || 'adminc';
    const target = zakupIntakes.find((z) => z.id === id);

    storageService.deleteZakupIntake(id);
    setZakupIntakes(storageService.getZakupIntakes());

    await deleteZakupIntakeFromFirestore(id);

    addSystemLog({
      userId: currentUsername,
      userRole: user?.role || 'admin',
      actionType: 'ombor_ochirish',
      actionTitle: `Zakup kirimi o'chirildi: ${target ? `${target.brand} - ${target.productName}` : id}`,
      details: target
        ? `${target.quantity} ${target.unitLabel} × ${formatMoney(target.purchasePrice)} = ${formatMoney(target.totalSum)} (Sana: ${target.intakeDate})`
        : `ID: ${id}`,
      metadata: {
        zakupId: id,
        isZakup: true,
      },
    });
    showToast(
      target
        ? `"${target.productName}" zakup yozuvi alohida bazadan o'chirildi.`
        : "Zakup yozuvi o'chirildi."
    );
  };

  // Update Zakup Intake (ham zakup bazasida ham ombor qoldig'ida sinxron yangilanadi)
  const handleUpdateZakupIntake = async (
    id: string,
    params: {
      quantity: number;
      unitType: 'package' | 'piece';
      purchasePrice: number;
      intakeDate: string;
      supplierName?: string;
      note?: string;
    }
  ) => {
    if (guardOfflineMutation('Zakup yozuvini tahrirlash')) return;
    const currentUsername = user?.username || 'adminc';
    const res = storageService.updateZakupIntake(id, params, currentUsername);
    if (!res) return;

    const { oldZakup, updatedZakup, updatedProduct } = res;
    setZakupIntakes([...storageService.getZakupIntakes()]);
    if (updatedProduct) {
      setWarehouseProducts([...storageService.getWarehouseProducts()]);
      syncWarehouseProductToFirestore(updatedProduct);
    }
    syncZakupIntakeToFirestore(updatedZakup);

    addSystemLog({
      userId: currentUsername,
      userRole: user?.role || 'admin',
      actionType: 'ombor_kirimi',
      actionTitle: `Zakup kirimi tahrirlandi: ${updatedZakup.brand} - ${updatedZakup.productName}`,
      details: `Miqdor: ${oldZakup.quantity} ${oldZakup.unitLabel} (${oldZakup.totalPieces} dona) → ${updatedZakup.quantity} ${updatedZakup.unitLabel} (${updatedZakup.totalPieces} dona) | Narx: ${formatMoney(oldZakup.purchasePrice)} → ${formatMoney(updatedZakup.purchasePrice)} | Jami: ${formatMoney(oldZakup.totalSum)} → ${formatMoney(updatedZakup.totalSum)} | Sana: ${oldZakup.intakeDate} → ${updatedZakup.intakeDate}${updatedZakup.supplierName ? ` | Yetkazib beruvchi: ${updatedZakup.supplierName}` : ''}`,
      metadata: {
        zakupId: updatedZakup.id,
        productId: updatedZakup.warehouseProductId,
        isZakup: true,
      },
    });
    showToast(`"${updatedZakup.productName}" zakup yozuvi muvaffaqiyatli yangilandi!`);
  };

  // Purge system audit logs after Excel transition (15 kunlik yoki oylik)
  const handlePurgeLogs = async (
    logIds: string[],
    archiveRecord: SystemLogPeriodArchive | SystemLogMonthlyArchiveRecord
  ) => {
    if (guardOfflineMutation('Tizim loglarini arxivga o‘tkazish')) return;
    try {
      // 1. Delete from Firestore systemLogs collection
      await deleteSystemLogsFromFirestore(logIds);
      // 2. Delete from local storage
      deleteLocalSystemLogs(logIds);
      // 3. Update active React state
      setSystemLogs((prev) => prev.filter((l) => !logIds.includes(l.id)));
      // 4. Save archive record into archive history
      if ('logs' in archiveRecord) {
        savePeriodArchive(archiveRecord as SystemLogPeriodArchive);
      } else {
        saveArchiveRecord(archiveRecord as SystemLogMonthlyArchiveRecord);
      }
      // 5. Toast feedback
      const label =
        'periodLabel' in archiveRecord
          ? (archiveRecord as SystemLogPeriodArchive).periodLabel
          : (archiveRecord as SystemLogMonthlyArchiveRecord).monthLabel;
      showToast(
        `«${label}» bo'yicha ${archiveRecord.logsCount} ta audit logi Excelga o'tdi va bazadan tozalandi.`
      );
    } catch (err) {
      console.error('Failed to purge system logs:', err);
      showToast("Audit loglarini tozalashda xatolik yuz berdi.");
    }
  };

  // Subscribe to storage changes & Firebase Firestore real-time sync (Web & PWA continuous auto-sync)
  useEffect(() => {
    getClientIpAddress().catch(() => {});
    // 0. Auto-reconcile any client balances that drifted from initialDebt + subsequent operations
    const initiallyReconciled = storageService.reconcileClientsWithInitialDebt();
    const initialAssignRes = storageService.ensureDefaultClientAgentAssignments();
    const initialClientsToSyncMap = new Map<string, Client>();
    initiallyReconciled.forEach((c) => initialClientsToSyncMap.set(c.id, c));
    initialAssignRes.changedClients.forEach((c) => initialClientsToSyncMap.set(c.id, c));
    if (initialClientsToSyncMap.size > 0) {
      setClients([...storageService.getClients()]);
      syncClientsBulkToFirestore(Array.from(initialClientsToSyncMap.values()));
    }

    // 1. Initial bootstrap to Firestore if remote is empty
    bootstrapFirestoreData(
      storageService.getClients(),
      storageService.getDailyPlans(),
      storageService.getWarehouseProducts()
    );

    const firestoreCallbacks = {
      onClientsChange: (remoteClients: Client[]) => {
        if (remoteClients) {
          const deletedIds = getDeletedClientIds();
          const cleanRemote = remoteClients.filter((c) => !deletedIds.has(c.id));

          // Pending offline creates
          const pendingSyncQueue = storageService.getSyncQueue();
          const pendingLocalCreates = pendingSyncQueue
            .filter((q) => q.action === 'create' && q.client)
            .map((q) => q.client as Client);

          const clientsMap = new Map<string, Client>();
          // 1. Start with existing valid local clients so quota-limited empty Firestore snapshots never wipe local data
          storageService.getClients().forEach((lc) => {
            if (lc && lc.id && !deletedIds.has(lc.id)) {
              clientsMap.set(lc.id, lc);
            }
          });

          // 2. Merge remote clients (newest updatedAt / most complete logs wins)
          cleanRemote.forEach((rc) => {
            const lc = clientsMap.get(rc.id);
            if (lc && lc.updatedAt && rc.updatedAt) {
              const lcMs = new Date(lc.updatedAt).getTime();
              const rcMs = new Date(rc.updatedAt).getTime();
              const lcLogs = Array.isArray(lc.logs) ? lc.logs.length : 0;
              const rcLogs = Array.isArray(rc.logs) ? rc.logs.length : 0;
              if (!isNaN(lcMs) && !isNaN(rcMs) && (lcMs > rcMs || (lcMs === rcMs && lcLogs > rcLogs))) {
                clientsMap.set(rc.id, lc);
                return;
              }
            }
            clientsMap.set(rc.id, rc);
          });

          // 3. Ensure any pending offline creates are included
          pendingLocalCreates.forEach((lc) => {
            if (lc && lc.id && !deletedIds.has(lc.id) && !clientsMap.has(lc.id)) {
              clientsMap.set(lc.id, lc);
            }
          });

          const mergedList = Array.from(clientsMap.values()).filter(
            (c) => !deletedIds.has(c.id)
          );
          storageService.saveClients(mergedList);
          const reconciledClients = storageService.reconcileClientsWithInitialDebt();
          const assignRes = storageService.ensureDefaultClientAgentAssignments();
          const finalClientsList =
            reconciledClients.length > 0 || assignRes.changedClients.length > 0
              ? storageService.getClients()
              : mergedList;
          setClients([...finalClientsList]);
          // Keep open client modals in sync with remote changes
          setSelectedClient((prev) =>
            prev ? finalClientsList.find((c) => c.id === prev.id) || prev : null
          );
          setPaymentClient((prev) =>
            prev ? finalClientsList.find((c) => c.id === prev.id) || prev : null
          );
          const clientsToResyncMap = new Map<string, Client>();
          reconciledClients.forEach((c) => clientsToResyncMap.set(c.id, c));
          assignRes.changedClients.forEach((c) => clientsToResyncMap.set(c.id, c));
          if (clientsToResyncMap.size > 0) {
            syncClientsBulkToFirestore(Array.from(clientsToResyncMap.values()));
          }
          // Re-evaluate dailyPlans so any plans belonging to removed clients disappear immediately
          setDailyPlans([...storageService.getActive24hPlans()]);
        }
      },
      onPlansChange: (remotePlans: DailyPlanItem[]) => {
        if (remotePlans) {
          const deletedIds = getDeletedClientIds();

          // Purge remote plans if they belong to explicitly deleted clients/plans or unintended synthetic plan_rec_ items
          const deletedPlanIds = getDeletedPlanIds();
          const hasPlanDeliveredProducts = (p: DailyPlanItem) =>
            Boolean(
              (p.productsDelivered && p.productsDelivered.length > 0) ||
                (p.actionsHistory &&
                  p.actionsHistory.some(
                    (a) => a.productsDelivered && a.productsDelivered.length > 0
                  ))
            );
          const hasPlanFinOps = (p: DailyPlanItem) =>
            Boolean(
              (p.financialAction && p.financialAction.amount > 0) ||
                (p.actionsHistory &&
                  p.actionsHistory.some(
                    (a) => a.financialAction && a.financialAction.amount > 0
                  ))
            );
          const isUnintendedRec = (p: DailyPlanItem) =>
            Boolean(
              p.id &&
                p.id.startsWith('plan_rec_') &&
                p.id.endsWith('_2026-11-05') &&
                !hasPlanDeliveredProducts(p) &&
                !hasPlanFinOps(p) &&
                !p.reopenedAt &&
                !(p.reopenHistory && p.reopenHistory.length > 0)
            );

          const cleanRemote = remotePlans.filter(
            (p) =>
              !deletedIds.has(p.clientId) &&
              !deletedPlanIds.has(p.id) &&
              !isUnintendedRec(p)
          );

          // Preserve local recently reopened, recently closed, or recently executed/edited plans against in-flight snapshots
          const localPlans = storageService.getDailyPlans();
          const localPlansById = new Map(localPlans.map((lp) => [lp.id, lp]));
          const localPlansByDateKey = new Map(
            localPlans.map((lp) => [`${lp.clientId}_${getPlanDateKey(lp)}`, lp])
          );

          const getCloseMs = (p: DailyPlanItem): number => {
            const wallStr = (p as any).closedUpdatedAt;
            const displayStr = (p as any).closedDisplayDate;
            const wallMs = wallStr ? new Date(wallStr).getTime() : 0;
            const displayMs = displayStr ? new Date(displayStr).getTime() : 0;
            const closedMs = p.closedAt ? new Date(p.closedAt).getTime() : 0;
            return Math.max(
              isNaN(wallMs) ? 0 : wallMs,
              isNaN(displayMs) ? 0 : displayMs,
              isNaN(closedMs) ? 0 : closedMs
            );
          };

          const getExecMs = (p: DailyPlanItem): number => {
            const execMs = p.lastExecutedAt ? new Date(p.lastExecutedAt).getTime() : 0;
            return isNaN(execMs) ? 0 : execMs;
          };

          const reconciledRemote: DailyPlanItem[] = cleanRemote.map((rp) => {
            const lp =
              localPlansById.get(rp.id) ||
              localPlansByDateKey.get(`${rp.clientId}_${getPlanDateKey(rp)}`);
            if (!lp) return rp;

            const lpClosed = Boolean(lp.isClosed || lp.status === 'yopildi');
            const rpClosed = Boolean(rp.isClosed || rp.status === 'yopildi');

            // 1. Local is reopened (open) while remote is still closed
            if (!lpClosed && lp.reopenedAt && rpClosed) {
              const localReopenMs = new Date(lp.reopenedAt).getTime();
              const remoteClosedMs = getCloseMs(rp) || new Date(rp.completedAt || 0).getTime();
              if (localReopenMs >= remoteClosedMs) {
                const preservedClosedDate =
                  lp.planDate ||
                  (lp as any).lastClosedDateKey ||
                  getClosedDateKey(rp) ||
                  rp.planDate;
                if (lp.id === rp.id) {
                  return lp;
                }
                const reopenedSynced: DailyPlanItem = {
                  ...rp,
                  isClosed: false,
                  closedWithoutAction: false,
                  status:
                    lp.status && lp.status !== 'yopildi'
                      ? lp.status
                      : ('rejalashtirilgan' as const),
                  planDate: preservedClosedDate,
                  lastClosedDateKey: preservedClosedDate,
                  reopenedAt: lp.reopenedAt,
                  reopenedBy: lp.reopenedBy,
                  reopenReason: lp.reopenReason,
                  actionDone: lp.actionDone,
                  completedAt: lp.completedAt,
                  productsDelivered: lp.productsDelivered,
                  deliveryPayment: lp.deliveryPayment,
                  financialAction: lp.financialAction,
                  actionsHistory: lp.actionsHistory || [],
                  actionsCount: lp.actionsCount ?? 0,
                  lastExecutedAt: lp.lastExecutedAt || rp.lastExecutedAt,
                  lastExecutedBy: lp.lastExecutedBy || rp.lastExecutedBy,
                } as DailyPlanItem;
                if (!lp.productsDelivered || lp.productsDelivered.length === 0) {
                  delete reopenedSynced.productsDelivered;
                  delete reopenedSynced.deliveryPayment;
                }
                if (!lp.financialAction || !(lp.financialAction.amount > 0)) {
                  delete reopenedSynced.financialAction;
                }
                delete reopenedSynced.closedAt;
                delete reopenedSynced.closedBy;
                delete reopenedSynced.closeReason;
                return reopenedSynced;
              }
            }

            // 2. Local is closed while remote is still open
            if (lpClosed && !rpClosed) {
              const localClosedMs = getCloseMs(lp);
              const remoteReopenMs = rp.reopenedAt ? new Date(rp.reopenedAt).getTime() : 0;
              if (!rp.reopenedAt || localClosedMs >= remoteReopenMs) {
                const closedSynced: DailyPlanItem =
                  lp.id === rp.id
                    ? lp
                    : {
                        ...rp,
                        isClosed: true,
                        status: 'yopildi',
                        closedWithoutAction: lp.closedWithoutAction,
                        closedAt: lp.closedAt,
                        closedBy: lp.closedBy,
                        closeReason: lp.closeReason,
                        productsDelivered: lp.productsDelivered,
                        deliveryPayment: lp.deliveryPayment,
                        financialAction: lp.financialAction,
                        actionsHistory: lp.actionsHistory || [],
                        lastExecutedAt: lp.lastExecutedAt || rp.lastExecutedAt,
                        lastExecutedBy: lp.lastExecutedBy || rp.lastExecutedBy,
                      };
                if (!lp.productsDelivered || lp.productsDelivered.length === 0) {
                  delete closedSynced.productsDelivered;
                  delete closedSynced.deliveryPayment;
                }
                if (!lp.financialAction || !(lp.financialAction.amount > 0)) {
                  delete closedSynced.financialAction;
                }
                delete closedSynced.reopenedAt;
                delete closedSynced.reopenedBy;
                delete closedSynced.reopenReason;
                (closedSynced as any).closedDisplayDate =
                  (lp as any).closedDisplayDate || lp.closedAt;
                (closedSynced as any).closedUpdatedAt =
                  (lp as any).closedUpdatedAt || lp.closedAt;
                return closedSynced;
              }
            }

            // 3. Local has newer execution/product/financial edits than remote
            const lpExecMs = getExecMs(lp);
            const rpExecMs = getExecMs(rp);
            if (lpExecMs > rpExecMs) {
              const mergedExec: DailyPlanItem =
                lp.id === rp.id
                  ? lp
                  : {
                      ...rp,
                      ...lp,
                      id: rp.id,
                      productsDelivered: lp.productsDelivered,
                      deliveryPayment: lp.deliveryPayment,
                      financialAction: lp.financialAction,
                      actionsHistory: lp.actionsHistory || [],
                    };
              if (!lp.productsDelivered || lp.productsDelivered.length === 0) {
                delete mergedExec.productsDelivered;
                delete mergedExec.deliveryPayment;
              }
              if (!lp.financialAction || !(lp.financialAction.amount > 0)) {
                delete mergedExec.financialAction;
              }
              return mergedExec;
            }

            return rp;
          });

          // Retain valid local plans whose client exists locally
          const activeClientIds = new Set(storageService.getClients().map((c) => c.id));
          const remoteIdsSet = new Set(reconciledRemote.map((rp) => rp.id));
          const remoteDateKeysSet = new Set(
            reconciledRemote.map((rp) => `${rp.clientId}_${getPlanDateKey(rp)}`)
          );
          for (const lp of localPlans) {
            if (!lp || !lp.clientId || !activeClientIds.has(lp.clientId)) continue;
            if (deletedIds.has(lp.clientId) || deletedPlanIds.has(lp.id)) continue;
            const lpDateKey = `${lp.clientId}_${getPlanDateKey(lp)}`;
            if (!remoteIdsSet.has(lp.id) && !remoteDateKeysSet.has(lpDateKey)) {
              reconciledRemote.push(lp);
              remoteIdsSet.add(lp.id);
              remoteDateKeysSet.add(lpDateKey);
            }
          }

          // Deduplicate by clientId+planDate so each client appears once per date
          const { uniquePlans } =
            storageService.deduplicatePlansByClient(reconciledRemote);

          storageService.saveDailyPlans(uniquePlans);
          const freshPlans = storageService.getActive24hPlans();
          setDailyPlans([...freshPlans]);
          setExecutingPlanItem((prev) => {
            if (!prev) return null;
            const prevOpen = Boolean(
              (prev.reopenedAt && !prev.closedAt) ||
                (!prev.isClosed && prev.status !== 'yopildi')
            );
            const exactMatch = freshPlans.find((p) => p.id === prev.id);
            if (exactMatch) {
              const nextClosed = Boolean(
                (exactMatch.isClosed || exactMatch.status === 'yopildi') &&
                  !(exactMatch.reopenedAt && !exactMatch.closedAt)
              );
              if (prevOpen && nextClosed) return prev;
              return exactMatch;
            }
            const openClientMatch = freshPlans.find(
              (p) =>
                p.clientId === prev.clientId &&
                ((p.reopenedAt && !p.closedAt) ||
                  (!p.isClosed && p.status !== 'yopildi'))
            );
            if (openClientMatch) {
              return openClientMatch;
            }
            const prevDateKey =
              prev.planDate || (prev.createdAt ? prev.createdAt.slice(0, 10) : '');
            const sameDateMatch = freshPlans.find((p) => {
              if (p.clientId !== prev.clientId) return false;
              const pDateKey =
                p.planDate || (p.createdAt ? p.createdAt.slice(0, 10) : '');
              return pDateKey === prevDateKey;
            });
            if (sameDateMatch) {
              const nextClosed = Boolean(
                (sameDateMatch.isClosed || sameDateMatch.status === 'yopildi') &&
                  !(sameDateMatch.reopenedAt && !sameDateMatch.closedAt)
              );
              if (prevOpen && nextClosed) return prev;
              return sameDateMatch;
            }
            return prev;
          });
        }
      },
      onWarehouseChange: (remoteProducts: WarehouseProduct[]) => {
        if (remoteProducts) {
          const deletedWhIds = getDeletedWarehouseIds();
          const whMap = new Map<string, WarehouseProduct>();

          // 1. Start with existing valid local warehouse products so empty Firestore snapshots never wipe local data
          storageService.getWarehouseProducts().forEach((lw) => {
            if (lw && lw.id && !deletedWhIds.has(lw.id)) {
              whMap.set(lw.id, lw);
            }
          });

          // 2. Merge remote warehouse products
          remoteProducts
            .filter((w) => w && w.id && !deletedWhIds.has(w.id))
            .forEach((rw) => {
              const lw = whMap.get(rw.id);
              if (!lw) {
                whMap.set(rw.id, rw);
                return;
              }
              const lwEditCount = lw.initialEditCount || 0;
              const rwEditCount = rw.initialEditCount || 0;
              const lwUpdatedTime = (lw as any).updatedAt
                ? new Date((lw as any).updatedAt).getTime()
                : 0;
              const rwUpdatedTime = (rw as any).updatedAt
                ? new Date((rw as any).updatedAt).getTime()
                : 0;
              if (lwEditCount > rwEditCount || (lwUpdatedTime > 0 && lwUpdatedTime > rwUpdatedTime)) {
                whMap.set(rw.id, lw);
                return;
              }
              const lwHist = Array.isArray(lw.stockHistory) ? lw.stockHistory : [];
              const rwHist = Array.isArray(rw.stockHistory) ? rw.stockHistory : [];
              const histMap = new Map<string, (typeof lwHist)[number]>();
              const primaryFirst =
                rwUpdatedTime > lwUpdatedTime || rwEditCount > lwEditCount
                  ? [...lwHist, ...rwHist]
                  : [...rwHist, ...lwHist];
              primaryFirst.forEach((h) => {
                if (!h) return;
                const key =
                  h.id ||
                  `${h.changeType || 'edit'}_${h.dateStr || ''}_${h.timestamp || ''}_${h.deltaPieces ?? ''}`;
                histMap.set(key, h);
              });
              const mergedHist = Array.from(histMap.values()).sort((a, b) =>
                String(b.timestamp || b.dateStr || '').localeCompare(String(a.timestamp || a.dateStr || ''))
              );
              whMap.set(rw.id, {
                ...rw,
                initialIntakeDate: rw.initialIntakeDate || lw.initialIntakeDate,
                initialIntakeUnitType: rw.initialIntakeUnitType || lw.initialIntakeUnitType,
                initialIntakeQuantity: rw.initialIntakeQuantity ?? lw.initialIntakeQuantity,
                initialTotalPieces: rw.initialTotalPieces ?? lw.initialTotalPieces,
                initialTotalVolume: rw.initialTotalVolume ?? lw.initialTotalVolume,
                initialEditCount: Math.max(rwEditCount, lwEditCount),
                stockHistory: mergedHist,
              });
            });

          const mergedWh = Array.from(whMap.values()).filter((w) => !deletedWhIds.has(w.id));
          storageService.saveWarehouseProducts(mergedWh);
          setWarehouseProducts([...storageService.getWarehouseProducts()]);
        }
      },
      onZakupIntakesChange: (remoteZakup: WarehouseZakupIntake[]) => {
        if (remoteZakup) {
          const deletedIds = getDeletedZakupIds();
          const zMap = new Map<string, WarehouseZakupIntake>();

          storageService.getZakupIntakes().forEach((lz) => {
            if (lz && lz.id && !deletedIds.has(lz.id)) {
              zMap.set(lz.id, lz);
            }
          });

          remoteZakup
            .filter((rz) => rz && rz.id && !deletedIds.has(rz.id))
            .forEach((rz) => {
              const lz = zMap.get(rz.id);
              if (!lz) {
                zMap.set(rz.id, rz);
                return;
              }
              const lTime = new Date(lz.updatedAt || lz.createdAt || 0).getTime();
              const rTime = new Date(rz.updatedAt || rz.createdAt || 0).getTime();
              if (rTime >= lTime) {
                zMap.set(rz.id, rz);
              }
            });

          const merged = Array.from(zMap.values())
            .filter((z) => !deletedIds.has(z.id))
            .sort(
              (a, b) =>
                new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
            );
          storageService.saveZakupIntakes(merged);
          setZakupIntakes([...storageService.getZakupIntakes()]);
        }
      },
      onLogsChange: (remoteLogs: SystemLog[]) => {
        if (remoteLogs) {
          if (remoteLogs.length > 0) {
            // Only purge clients/warehouse items that are still present in active local storage
            const activeClientIds = new Set(storageService.getClients().map((c) => c.id));
            const activeWhIds = new Set(storageService.getWarehouseProducts().map((w) => w.id));
            let anyDeletedFound = false;
            let anyWarehouseDeletedFound = false;
            remoteLogs.forEach((logItem) => {
              if (logItem.actionType === 'mijoz_ochirish') {
                const delId =
                  logItem.metadata?.deletedClientId || logItem.metadata?.clientId;
                if (delId && typeof delId === 'string' && activeClientIds.has(delId)) {
                  storageService.deleteClient(delId);
                  activeClientIds.delete(delId);
                  anyDeletedFound = true;
                }
              }
              if (logItem.actionType === 'ombor_ochirish') {
                const delWhId =
                  logItem.metadata?.deletedWarehouseId || logItem.metadata?.productId;
                if (delWhId && typeof delWhId === 'string' && activeWhIds.has(delWhId)) {
                  storageService.deleteWarehouseProduct(delWhId);
                  activeWhIds.delete(delWhId);
                  anyWarehouseDeletedFound = true;
                }
              }
            });
            if (anyDeletedFound) {
              setClients([...storageService.getClients()]);
              setDailyPlans([...storageService.getActive24hPlans()]);
              setMonthlyPlans([...storageService.getMonthlyPlans()]);
            }
            if (anyWarehouseDeletedFound) {
              setWarehouseProducts([...storageService.getWarehouseProducts()]);
            }
          }
          saveLocalSystemLogs(remoteLogs);
          setSystemLogs([...remoteLogs]);
        }
      },
      onMonthlyPlansChange: (remoteMonthlyPlans: MonthlyPlan[]) => {
        if (remoteMonthlyPlans) {
          const deletedPlanIds = getDeletedPlanIds();
          const cleanRemoteMonthly = remoteMonthlyPlans.filter(
            (rp) => rp && rp.id && !deletedPlanIds.has(rp.id)
          );
          const remoteIds = new Set<string>(cleanRemoteMonthly.map((rp) => rp.id));

          // Always filter local plans by deletedPlanIds so admin deletions propagate cleanly,
          // but NEVER wipe non-deleted local plans just because a stale remote snapshot is empty!
          const localPlans = storageService
            .getMonthlyPlans()
            .filter((lp) => lp && lp.id && !deletedPlanIds.has(lp.id));
          const localMap = new Map<string, MonthlyPlan>();
          localPlans.forEach((lp) => localMap.set(lp.id, lp));

          const mergedMap = new Map<string, MonthlyPlan>();
          localPlans.forEach((lp) => mergedMap.set(lp.id, lp));

          const plansToRePush: MonthlyPlan[] = [];

          cleanRemoteMonthly.forEach((rp) => {
            const existing = localMap.get(rp.id);
            if (!existing) {
              mergedMap.set(rp.id, rp);
            } else {
              const rTime = new Date(rp.updatedAt || rp.createdAt || 0).getTime();
              const lTime = new Date(existing.updatedAt || existing.createdAt || 0).getTime();
              const rHistLen = rp.editHistory?.length || 0;
              const lHistLen = existing.editHistory?.length || 0;
              if (rHistLen > lHistLen || (rHistLen === lHistLen && rTime >= lTime)) {
                mergedMap.set(rp.id, rp);
              } else {
                mergedMap.set(rp.id, existing);
                plansToRePush.push(existing);
              }
            }
          });

          // Any non-deleted local plan missing from remote snapshot is preserved and synced back to cloud
          localPlans.forEach((lp) => {
            if (!remoteIds.has(lp.id)) {
              plansToRePush.push(lp);
            }
          });

          const mergedList = Array.from(mergedMap.values())
            .filter((mp) => !deletedPlanIds.has(mp.id))
            .sort(
              (a, b) =>
                new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
            );
          storageService.saveMonthlyPlans(mergedList);
          setMonthlyPlans([...storageService.getMonthlyPlans()]);

          if (plansToRePush.length > 0) {
            plansToRePush.forEach((planItem) => {
              syncMonthlyPlanToFirestore(planItem);
            });
          }
        }
      },
      onAgentMonthlyPlanPermissionChange: (remotePerm: AgentMonthlyPlanPermission) => {
        if (!remotePerm) return;
        const localPerm = storageService.getAgentMonthlyPlanPermission();
        const remoteMs = remotePerm.updatedAt ? new Date(remotePerm.updatedAt).getTime() : 0;
        const localMs = localPerm.updatedAt ? new Date(localPerm.updatedAt).getTime() : 0;
        if (remoteMs >= localMs) {
          storageService.saveAgentMonthlyPlanPermission(remotePerm);
          setAgentMonthlyPlanPermission({ ...remotePerm });
        }
      },
      onManagedProfilesChange: (remoteProfiles: ManagedUserProfile[]) => {
        if (!Array.isArray(remoteProfiles)) return;
        const merged = mergeManagedProfilesLists([
          storageService.getManagedProfiles(),
          remoteProfiles,
        ]);
        storageService.saveManagedProfiles(merged);
        setManagedProfiles([...merged]);
        enforceActiveSessionWithProfiles(merged);
      },
      onDeviceSessionsChange: (remoteSessions: UserDeviceSession[]) => {
        if (!Array.isArray(remoteSessions)) return;
        const merged = mergeDeviceSessionsLists([
          storageService.getDeviceSessions(),
          remoteSessions,
        ]);
        storageService.saveDeviceSessions(merged);
        setDeviceSessions([...merged]);
      },
    };

    // 2. Realtime listener to Firestore (instant WebSocket/WebChannel push)
    const unsubFirestore = subscribeToFirestoreData(firestoreCallbacks);

    // 3. Automatic server pull & offline queue flush (for PWA & Web zero-touch sync)
    const runSilentAutoSync = async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      try {
        // Flush any queued offline mutations automatically in a single bulk batch
        const queue = storageService.getSyncQueue();
        if (queue.length > 0) {
          const queuedClients = queue
            .filter((item) => (item.action === 'create' || item.action === 'update') && item.client)
            .map((item) => item.client as Client);
          if (queuedClients.length > 0) {
            await syncClientsBulkToFirestore(queuedClients);
          }
          if (!isOfflineNow()) {
            storageService.clearSyncQueue();
            setPendingSyncCount(0);
          }
        }
        // Pull latest state directly from Firestore server
        await pullAllFromFirestoreServer(firestoreCallbacks);
      } catch {
        // silent background sync
      }
    };

    // Immediate pull on app entry / login
    runSilentAutoSync();

    let lastClientsRef: Client[] | null = null;
    let lastWarehouseRef: WarehouseProduct[] | null = null;
    let lastZakupRef: WarehouseZakupIntake[] | null = null;
    let lastMonthlyRef: MonthlyPlan[] | null = null;
    let lastPlansSig = '';
    let lastLogsSig = '';
    let lastPendingCount = -1;

    const updateFromStorage = () => {
      const freshClients = storageService.getClients();
      if (freshClients !== lastClientsRef) {
        lastClientsRef = freshClients;
        setClients([...freshClients]);
        setSelectedClient((prev) => (prev ? freshClients.find((c) => c.id === prev.id) || prev : null));
      }

      const freshPlans = storageService.getActive24hPlans();
      const plansSig = freshPlans
        .map(
          (p) =>
            `${p.id}:${p.status}:${p.isClosed ? 1 : 0}:${p.lastExecutedAt || ''}:${p.closedAt || ''}:${p.reopenedAt || ''}:${(p.actionsHistory || []).length}`
        )
        .join('|');
      if (plansSig !== lastPlansSig) {
        lastPlansSig = plansSig;
        setDailyPlans([...freshPlans]);
      }

      const freshMonthly = storageService.getMonthlyPlans();
      if (freshMonthly !== lastMonthlyRef) {
        lastMonthlyRef = freshMonthly;
        setMonthlyPlans([...freshMonthly]);
      }

      const freshWarehouse = storageService.getWarehouseProducts();
      if (freshWarehouse !== lastWarehouseRef) {
        lastWarehouseRef = freshWarehouse;
        setWarehouseProducts([...freshWarehouse]);
      }

      const freshZakup = storageService.getZakupIntakes();
      if (freshZakup !== lastZakupRef) {
        lastZakupRef = freshZakup;
        setZakupIntakes([...freshZakup]);
      }

      const pendingCnt = storageService.getSyncQueue().length;
      if (pendingCnt !== lastPendingCount) {
        lastPendingCount = pendingCnt;
        setPendingSyncCount(pendingCnt);
      }

      const freshLogs = getLocalSystemLogs();
      const logsSig = `${freshLogs.length}:${freshLogs[0]?.id || ''}:${freshLogs[0]?.timestamp || ''}`;
      if (logsSig !== lastLogsSig) {
        lastLogsSig = logsSig;
        setSystemLogs([...freshLogs]);
      }

      const freshProfiles = storageService.getManagedProfiles();
      setManagedProfiles((prev) => {
        const prevSig = prev
          .map((p) => `${p.username}:${p.isFrozen ? 1 : 0}:${p.status}:${p.updatedAt}`)
          .join('|');
        const nextSig = freshProfiles
          .map((p) => `${p.username}:${p.isFrozen ? 1 : 0}:${p.status}:${p.updatedAt}`)
          .join('|');
        return prevSig === nextSig ? prev : [...freshProfiles];
      });
      enforceActiveSessionWithProfiles(freshProfiles);

      const freshDevices = storageService.getDeviceSessions();
      setDeviceSessions((prev) => {
        const prevSig = prev
          .map((d) => `${d.id}:${d.isLoggedIn ? 1 : 0}:${d.lastActiveAt}:${d.revokedAt || ''}`)
          .join('|');
        const nextSig = freshDevices
          .map((d) => `${d.id}:${d.isLoggedIn ? 1 : 0}:${d.lastActiveAt}:${d.revokedAt || ''}`)
          .join('|');
        return prevSig === nextSig ? prev : [...freshDevices];
      });
    };

    updateFromStorage();
    const unsubscribe = storageService.subscribe(updateFromStorage);

    // Sync when tab/PWA regains visibility, window focus, pageshow, or network online (throttled to avoid focus storms)
    let lastFocusSyncAt = 0;
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        const now = Date.now();
        if (now - lastFocusSyncAt < 3000) return;
        lastFocusSyncAt = now;
        runSilentAutoSync();
      }
    };
    const handleOnline = () => {
      storageService.invalidateAllCaches();
      updateFromStorage();
      runSilentAutoSync();
    };
    const handleCrossTabStorage = () => {
      storageService.invalidateAllCaches();
      updateFromStorage();
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    window.addEventListener('pageshow', handleVisibilityOrFocus);
    window.addEventListener('online', handleOnline);
    window.addEventListener('storage', handleCrossTabStorage);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    // Finalize expired 12-hour profile deletions & heartbeat sync
    const profileExpiryTimer = setInterval(() => {
      if (isOfflineNow()) return;
      const res = storageService.finalizeExpiredManagedProfiles();
      if (res.finalized.length > 0) {
        setManagedProfiles([...res.profiles]);
        res.finalized.forEach((fp) => {
          addSystemLog({
            userId: fp.deleteRequestedBy || 'adminc1',
            userRole: 'admin',
            actionType: 'profil_ochirildi',
            actionTitle: `Profil 12 soatlik muddat tugagach o'chirildi (@${fp.username})`,
            details: `${fp.name} (@${fp.username}, ${fp.role}) profili avtomatik o'chirildi. Barcha eski yozuvlari tizimda saqlanib qoldi.`,
            metadata: { targetUsername: fp.username },
          });
        });
        syncManagedProfilesToFirestore(res.profiles);
        enforceActiveSessionWithProfiles(res.profiles);
      }
    }, 15000);

    // Lightweight 45-second heartbeat backup (realtime listener + 10s conditional relay already handle active updates)
    const heartbeatTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        runSilentAutoSync();
      }
    }, 45000);

    return () => {
      clearInterval(profileExpiryTimer);
      clearInterval(heartbeatTimer);
      unsubscribe();
      unsubFirestore();
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('pageshow', handleVisibilityOrFocus);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('storage', handleCrossTabStorage);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [user, enforceActiveSessionWithProfiles]);

  // Continuously enforce active session against managedProfiles updates
  useEffect(() => {
    enforceActiveSessionWithProfiles(managedProfiles);
  }, [managedProfiles, enforceActiveSessionWithProfiles]);

  // Active device session heartbeat (records current device IP/MAC + live online status)
  useEffect(() => {
    if (!isAuthenticated || !user) return;
    let cancelled = false;

    touchDeviceHeartbeatSession(user, true)
      .then((session) => {
        if (!cancelled && session) {
          setDeviceSessions([...storageService.getDeviceSessions()]);
        }
      })
      .catch(() => {});

    const sendHeartbeatIfVisible = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState !== 'hidden' &&
        (typeof navigator === 'undefined' || navigator.onLine)
      ) {
        touchDeviceHeartbeatSession(user)
          .then((session) => {
            if (!cancelled && session) {
              setDeviceSessions([...storageService.getDeviceSessions()]);
            }
          })
          .catch(() => {});
      }
    };

    const timer = setInterval(sendHeartbeatIfVisible, 45_000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        sendHeartbeatIfVisible();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [isAuthenticated, user]);

  const currentUserOnlineDevicesCount = useMemo(() => {
    if (!user) return 1;
    const cleanU = normalizeDeviceSessionUsername(user.username);
    const nowMs = Date.now();
    const count = deviceSessions.filter((s) => {
      if (normalizeDeviceSessionUsername(s.username) !== cleanU) return false;
      if (!s.isLoggedIn || s.revokedAt) return false;
      const lastMs = new Date(s.lastActiveAt || s.loginAt || 0).getTime();
      return Number.isFinite(lastMs) && nowMs - lastMs <= 120_000;
    }).length;
    return Math.max(1, count);
  }, [deviceSessions, user]);

  // Compute KPI Summary Stats
  const stats: SummaryStats = useMemo(() => {
    let totalDebt = 0;
    let totalAdvance = 0;
    let totalProductsValue = 0;
    let debtorsCount = 0;
    let creditorsCount = 0;

    clients.forEach((c) => {
      totalDebt += c.currentDebt || 0;
      totalAdvance += c.currentAdvance || 0;
      if (c.currentDebt > 0) debtorsCount++;
      if (c.currentAdvance > 0) creditorsCount++;

      const prodSum = c.products.reduce(
        (sum, p) => sum + (p.totalPrice || p.quantity * p.unitPrice),
        0
      );
      totalProductsValue += prodSum;
    });

    return {
      totalClients: clients.length,
      totalDebt,
      totalAdvance,
      totalProductsValue,
      debtorsCount,
      creditorsCount,
    };
  }, [clients]);

  // Handle Save (Add or Edit) Client
  const handleSaveClient = (
    data: Omit<Client, 'id' | 'createdAt' | 'updatedAt' | 'syncStatus'>
  ) => {
    if (guardOfflineMutation(editingClient ? 'Mijozni tahrirlash' : "Yangi mijoz qo'shish")) return;
    const currentUsername = user?.username || 'adminc';
    if (editingClient) {
      if (user?.role === 'agent' || currentUsername === 'agentp1' || currentUsername === 'agentc1') {
        showToast("Agentlar mijoz ma'lumotlarini tahrirlash huquqiga ega emas!");
        setEditingClient(null);
        setIsFormModalOpen(false);
        return;
      }
      const updated = storageService.updateClient(editingClient.id, data);
      if (updated) {
        setClients([...storageService.getClients()]);
        setSelectedClient((prev) => (prev && prev.id === updated.id ? updated : prev));
        syncClientToFirestore(updated);
      }
      addSystemLog({
        userId: currentUsername,
        userRole: user?.role || 'admin',
        actionType: 'mijoz_tahrirlash',
        actionTitle: `Mijoz ma'lumotlari tahrirlandi: ${data.name}`,
        details: `Telefon: ${data.phone}, Manzil: ${data.address || ''}, Dastlabki qarz: ${updated?.initialDebt ?? data.initialDebt ?? 0} USD, Joriy qarz: ${updated?.currentDebt ?? data.currentDebt ?? 0} USD`,
      });
      showToast(`"${data.name}" ma'lumotlari yangilandi.`);
    } else {
      if (user?.role !== 'admin' && currentUsername !== 'adminc' && currentUsername !== 'adminc1') {
        showToast("Yangi mijozni faqatgina admin kirita oladi!");
        setEditingClient(null);
        setIsFormModalOpen(false);
        return;
      }
      const saved = storageService.addClient(data, currentUsername);
      syncClientToFirestore(saved);
      addSystemLog({
        userId: currentUsername,
        userRole: user?.role || 'admin',
        actionType: 'mijoz_yaratish',
        actionTitle: `Yangi mijoz qo'shildi: ${data.name}`,
        details: `Telefon: ${data.phone}, Manzil: ${data.address || ''}, Boshlang'ich qarz: ${data.currentDebt || 0} USD`,
      });
      showToast(`Yangi mijoz "${data.name}" muvaffaqiyatli saqlandi! (${currentUsername})`);
    }
    setEditingClient(null);
    setClientFormInitialMode('single');
    setIsFormModalOpen(false);
  };

  // Handle Bulk Import Clients from Excel (.xlsx) — Faqat Adminlar (adminc va adminc1) uchun
  const handleBulkImportClients = async (clientsData: ImportedClientPayload[]) => {
    if (guardOfflineMutation('Mijozlarni Excel import qilish')) return;
    const currentUsername = user?.username || 'adminc';
    if (user?.role !== 'admin' && currentUsername !== 'adminc' && currentUsername !== 'adminc1') {
      showToast("Faqat adminlar Excel (.xlsx) fayldan mijozlarni yuklash huquqiga ega!");
      return;
    }

    if (!clientsData || clientsData.length === 0) return;

    const createdClients = storageService.addClientsBulk(clientsData, currentUsername);
    setClients(storageService.getClients());

    // Sync imported clients to Server Relay & chunked Cloud Snapshots
    await syncClientsBulkToFirestore(createdClients);

    const totalDebtImported = createdClients.reduce((sum, c) => sum + (c.currentDebt || 0), 0);

    addSystemLog({
      userId: currentUsername,
      userRole: 'admin',
      actionType: 'mijoz_yaratish',
      actionTitle: `Excel (.xlsx) fayldan ${createdClients.length} ta yangi mijoz yuklandi`,
      details: `Jami yuklangan mijozlar: ${createdClients.length} ta. Umumiy boshlang'ich qarz: ${totalDebtImported.toLocaleString('uz-UZ')} USD. Ismlar: ${createdClients
        .slice(0, 8)
        .map((c) => c.name)
        .join(', ')}${createdClients.length > 8 ? '...' : ''}`,
    });

    if (isFirestoreQuotaLimited()) {
      showToast(
        `${createdClients.length} ta mijoz serverga yuklandi, ammo Firebase kunlik bepul limiti to'lgani uchun boshqa qurilmalar faqat shu manzil orqali ko'ra oladi.`
      );
    } else {
      showToast(
        `Excel (.xlsx) fayldan ${createdClients.length} ta yangi mijoz bazaga muvaffaqiyatli yuklandi!`
      );
    }
    setEditingClient(null);
    setClientFormInitialMode('single');
    setIsFormModalOpen(false);
  };

  // Handle Delete Client (Faqat admin vakolatiga ega foydalanuvchilar)
  const handleDeleteClient = async (clientId: string) => {
    if (guardOfflineMutation("Mijozni o'chirish")) return;
    if (user?.role !== 'admin') {
      showToast("Faqat admin vakolatiga ega foydalanuvchi mijozni o'chirish huquqiga ega!");
      return;
    }

    const currentUsername = user?.username || 'adminc';
    const client = clients.find((c) => c.id === clientId);

    // Collect any plan IDs associated with this client BEFORE deleting locally
    const planIdsToDelete = Array.from(
      new Set([
        ...dailyPlans.filter((p) => p.clientId === clientId).map((p) => p.id),
        ...storageService
          .getDailyPlans()
          .filter((p) => p.clientId === clientId)
          .map((p) => p.id),
      ])
    );

    // 1. Immediately blacklist client ID & delete client + cascade plans + monthly plan debts in local storage
    markClientAsDeleted(clientId);
    storageService.deleteClient(clientId);

    // 2. Update React states immediately for instant UI feedback across all sections
    setClients(storageService.getClients());
    setDailyPlans(storageService.getActive24hPlans(undefined));
    setMonthlyPlans(storageService.getMonthlyPlans());

    // 3. Close any open modal if this client or its plan was selected
    if (selectedClient?.id === clientId) {
      setSelectedClient(null);
      setIsDetailModalOpen(false);
    }
    if (paymentClient?.id === clientId) {
      setPaymentClient(null);
      setIsPaymentModalOpen(false);
    }
    if (editingClient?.id === clientId) {
      setEditingClient(null);
      setIsFormModalOpen(false);
    }
    if (warehouseDebtClient?.id === clientId) {
      setWarehouseDebtClient(null);
      setIsAddWarehouseDebtOpen(false);
    }
    if (executingPlanItem?.clientId === clientId) {
      setExecutingPlanItem(null);
    }

    // 4. Delete client document, cascade plans, and update monthlyPlans in Firestore
    await deleteClientFromFirestore(clientId, planIdsToDelete);

    // 5. Record audit log with deletedClientId metadata so all agent sessions also purge immediately
    addSystemLog({
      userId: currentUsername,
      userRole: user?.role || 'admin',
      actionType: 'mijoz_ochirish',
      actionTitle: `Mijoz va unga oid barcha ma'lumotlar to'liq o'chirildi: ${client?.name || clientId}`,
      details: client
        ? `Nomi: ${client.name}, Telefon: ${client.phone}, Manzil: ${client.address || ''}, Qarz: ${client.currentDebt || 0} USD`
        : `ID: ${clientId}`,
      metadata: {
        clientId,
        deletedClientId: clientId,
        deletedPlanIds: planIdsToDelete,
      },
    });

    showToast(
      client
        ? `"${client.name}" va unga oid barcha rejalar hamda ma'lumotlar butun bazadan to'liq o'chirildi.`
        : "Mijoz va unga oid barcha ma'lumotlar butun bazadan to'liq o'chirildi."
    );
  };

  // Handle Quick Payment / Debt change
  const handleSavePayment = (
    clientId: string,
    newDebt: number,
    newAdvance: number,
    noteAddition: string,
    conversionMeta?: {
      amountUzs?: number;
      exchangeRate?: number;
      purpose?: 'payment' | 'product';
      paymentMethodLabel?: string;
      usdAmount?: number;
    }
  ) => {
    if (guardOfflineMutation("To'lov / qarzni saqlash")) return;
    const currentUsername = user?.username || 'adminc';
    const updated = storageService.updateDebtOrAdvance(
      clientId,
      newDebt,
      newAdvance,
      noteAddition,
      currentUsername,
      conversionMeta
    );
    if (updated) {
      syncClientToFirestore(updated);
      addSystemLog({
        userId: currentUsername,
        userRole: user?.role || 'admin',
        actionType: 'tushum_qabul',
        actionTitle: `To'lov / Qarzdorlik o'zgartirildi: ${updated.name}`,
        details: `Yangi qarz: ${newDebt.toLocaleString('uz-UZ')} USD, Yangi haqdorlik: ${newAdvance.toLocaleString('uz-UZ')} USD. Izoh: ${noteAddition}`,
      });
      showToast(`Hisob-kitob yangilandi (${currentUsername}): ${noteAddition}`);
      if (selectedClient && selectedClient.id === clientId) {
        setSelectedClient(updated);
      }
    }
    setIsPaymentModalOpen(false);
  };

  // Handle Create Daily Plan (Agent selects clients with notes and optional custom date - works offline & online)
  const handleConfirmPlan = (selections: PlanSelectionItem[], planDate?: string) => {
    if (guardOfflineMutation('Kunlik reja tuzish')) return;
    const currentUsername = user?.username || 'agentp1';
    const deviceMeta = getClientDeviceMetaSync();
    const newItems = storageService.createDailyPlan(currentUsername, selections, planDate, deviceMeta);
    setDailyPlans([...storageService.getActive24hPlans()]);
    newItems.forEach((item) => syncPlanToFirestore(item));
    const dateLabel = planDate ? formatDateDMY(planDate) : 'Bugungi';
    const firstUpdatedChange = newItems.map((n) => n.changeHistory?.[0]).find(Boolean);
    addSystemLog({
      userId: currentUsername,
      userRole: user?.role || 'agent',
      actionType: 'reja_tuzish',
      actionTitle: `${dateLabel} kunlik reja tuzildi (${newItems.length} ta mijoz)`,
      details: `Sana: ${dateLabel}. Rejaga kiritilgan mijozlar: ${newItems.map((n) => n.clientName).join(', ')}`,
      metadata: {
        planAuditEvent: true,
        changeKind: 'plan_created',
        wasClosed: Boolean(firstUpdatedChange?.wasClosed),
        editContext: firstUpdatedChange?.editContext || 'open_plan',
        planDate: planDate || (newItems[0] ? getPlanDateKey(newItems[0]) : undefined),
        planIds: newItems.map((n) => n.id),
        clientIds: newItems.map((n) => n.clientId),
        clientNames: newItems.map((n) => n.clientName),
      },
    });
    showToast(`${dateLabel} uchun ${newItems.length} ta mijoz rejalashtirildi.`);
  };

  // Handle Update Plan Note
  const handleUpdatePlanNote = (planItemId: string, note: string) => {
    if (guardOfflineMutation('Reja izohini tahrirlash')) return;
    const currentUsername = user?.username || 'adminc';
    const deviceMeta = getClientDeviceMetaSync();
    const prevPlan =
      dailyPlans.find((p) => p.id === planItemId) ||
      storageService.getDailyPlans().find((p) => p.id === planItemId);
    const oldNote = (prevPlan?.planNote || '').trim();
    const { wasClosed: noteWasClosed, editContext: noteEditContext } = resolvePlanEditContext(prevPlan);
    storageService.updateDailyPlanNote(planItemId, note, currentUsername, deviceMeta);
    const updated = storageService.getDailyPlans().find((p) => p.id === planItemId);
    if (updated) {
      syncPlanToFirestore(updated);
      if (oldNote !== note.trim()) {
        addSystemLog({
          userId: currentUsername,
          userRole: user?.role || 'agent',
          actionType: 'amal_bajarish',
          actionTitle: `Reja izohi tahrirlandi (@${currentUsername}): ${updated.clientName}`,
          details: `Mijoz: ${updated.clientName} (${getPlanDateKey(updated)}). Oldingi izoh: "${oldNote || "Yo'q"}" -> Yangi izoh: "${note.trim() || "Olib tashlandi"}".`,
          metadata: {
            planAuditEvent: true,
            planId: updated.id,
            clientId: updated.clientId,
            clientName: updated.clientName,
            planDate: getPlanDateKey(updated),
            originalAuthor: updated.createdBy || updated.agentUsername,
            changeKind: 'note_updated',
            wasClosed: noteWasClosed,
            editContext: noteEditContext,
            summary: `Reja izohi o'zgartirildi`,
            changes: [
              {
                field: 'Reja izohi',
                before: oldNote || "Izoh yo'q",
                after: note.trim() || "Izoh olib tashlandi",
              },
            ],
          },
        });
      }
    }
    setDailyPlans([...storageService.getActive24hPlans()]);
    showToast("Reja izohi yangilandi.");
  };

  // Handle Update Planned Action / Amount / Note (from ExecutePlanModal Nakladnoy tab)
  const handleUpdatePlannedDetails = (
    planItemId: string,
    updates: {
      plannedAction: PlanActionType;
      plannedAmount?: number;
      planNote?: string;
    }
  ) => {
    if (guardOfflineMutation('Reja amalini tahrirlash')) return;
    const currentUsername = user?.username || 'adminc';
    const deviceMeta = getClientDeviceMetaSync();
    const updated = storageService.updateDailyPlanDetails(
      planItemId,
      updates,
      currentUsername,
      deviceMeta
    );
    if (!updated) return;
    syncPlanToFirestore(updated);
    const freshPlans = storageService.getDailyPlans();
    setDailyPlans([...freshPlans]);
    setExecutingPlanItem((prev) => (prev && prev.id === planItemId ? updated : prev));
    showToast("Rejadagi amal yangilandi.");
  };

  // All client reminders derived from clients
  const allReminders = useMemo(() => {
    const _len = clients.length;
    void _len;
    return storageService.getReminders();
  }, [clients]);

  const pendingRemindersCount = useMemo(
    () => allReminders.filter((r) => r.status === 'kutilmoqda').length,
    [allReminders]
  );

  // Handle Save Reminder from ExecutePlanModal
  const handleSaveReminder = useCallback(
    (data: { clientId: string; planId?: string; reminderDate: string; note: string }) => {
      if (guardOfflineMutation("Eslatma qo'shish")) return;
      const currentUsername = user?.username || 'agentp1';
      const res = storageService.addReminder({
        clientId: data.clientId,
        planId: data.planId,
        reminderDate: data.reminderDate,
        note: data.note,
        createdBy: currentUsername,
      });
      if (res && res.updatedClient) {
        setClients([...storageService.getClients()]);
        syncClientToFirestore(res.updatedClient);
        addSystemLog({
          userId: currentUsername,
          userRole: user?.role || 'agent',
          actionType: 'amal_bajarish',
          actionTitle: `Mijoz uchun eslatma qo'yildi: ${res.updatedClient.name} (${data.reminderDate})`,
          details: `Eslatma sanasi: ${data.reminderDate}. Izoh: ${data.note}`,
        });
        showToast(
          `${res.updatedClient.name} uchun ${formatDateDMY(data.reminderDate)} sanasiga eslatma saqlandi!`
        );
      }
    },
    [user]
  );

  // Handle Toggle Reminder Status (Kutilmoqda <-> Bajarildi)
  const handleToggleReminderStatus = useCallback(
    (reminderId: string, clientId: string) => {
      if (guardOfflineMutation("Eslatma holatini o'zgartirish")) return;
      const currentUsername = user?.username || 'agentp1';
      const updatedClient = storageService.toggleReminderStatus(
        reminderId,
        clientId,
        currentUsername
      );
      if (updatedClient) {
        setClients([...storageService.getClients()]);
        setSelectedClient((prev) => (prev && prev.id === clientId ? updatedClient : prev));
        syncClientToFirestore(updatedClient);
        const rem = updatedClient.reminders?.find((r) => r.id === reminderId);
        if (rem) {
          addSystemLog({
            userId: currentUsername,
            userRole: user?.role || 'agent',
            actionType: 'amal_bajarish',
            actionTitle:
              rem.status === 'bajarildi'
                ? `Eslatma bajarildi deb belgilandi (✓): ${updatedClient.name}`
                : `Eslatma qayta kutilmoqda holatiga o'tkazildi: ${updatedClient.name}`,
            details: `Eslatma (${rem.reminderDate}): "${rem.note}". Tick bosdi: @${currentUsername}`,
          });
        }
        showToast(
          rem?.status === 'bajarildi'
            ? `Eslatma bajarildi (✓ — @${currentUsername})`
            : 'Eslatma holati yangilandi.'
        );
      }
    },
    [user]
  );

  // Handle Delete Reminder
  const handleDeleteReminder = useCallback((reminderId: string, clientId: string) => {
    if (guardOfflineMutation("Eslatmani o'chirish")) return;
    const updatedClient = storageService.deleteReminder(reminderId, clientId);
    if (updatedClient) {
      setClients([...storageService.getClients()]);
      setSelectedClient((prev) => (prev && prev.id === clientId ? updatedClient : prev));
      syncClientToFirestore(updatedClient);
      showToast("Eslatma o'chirildi.");
    }
  }, []);

  // Handle Execute Client Plan directly from Reminder Table
  const handleExecuteClientFromReminder = useCallback(
    (reminder: ClientReminder) => {
      const openPlan = dailyPlans.find(
        (p) =>
          p.clientId === reminder.clientId &&
          !p.isClosed &&
          p.status !== 'yopildi'
      );
      if (openPlan) {
        setExecutingPlanItem(openPlan);
        return;
      }
      if (guardOfflineMutation('Eslatmadan kunlik reja yaratish')) return;
      const currentUsername = user?.username || 'agentp1';
      const created = storageService.createDailyPlan(currentUsername, [
        {
          clientId: reminder.clientId,
          plannedAction: 'joyiga borildi',
          planNote: `Eslatma (${reminder.reminderDate}): ${reminder.note}`,
        },
      ]);
      setDailyPlans([...storageService.getActive24hPlans()]);
      created.forEach((item) => syncPlanToFirestore(item));
      if (created.length > 0) {
        setExecutingPlanItem(created[0]);
      }
    },
    [dailyPlans, user]
  );

  // Handle Execute Daily Plan (Agent submits report - works offline & online)
  const handleSavePlanReport = (
    planItemId: string,
    report: {
      actionDone: PlanActionType;
      financialAction?: {
        method: FinancialMethodType;
        methodLabel: string;
        amount: number;
        amountUzs?: number;
        exchangeRate?: number;
        currency?: string;
        note?: string;
        splits?: FinancialPaymentSplit[];
      };
      productsDelivered?: ProductItem[];
      deliveryPayment?: DeliveryPaymentInfo;
      productsReturned?: Array<{
        productId: string;
        name: string;
        unit: string;
        quantity: number;
        unitPrice?: number;
        warehouseId?: string;
      }>;
      replaceReturnedProducts?: boolean;
      reportNote?: string;
    },
    closeAfterSave?: boolean,
    closeDate?: string
  ) => {
    if (guardOfflineMutation('Hisobot topshirish')) return;
    const currentUsername = user?.username || 'agentp1';
    const deviceMeta = getClientDeviceMetaSync();
    const targetPlan =
      dailyPlans.find((p) => p.id === planItemId) ||
      storageService.getDailyPlans().find((p) => p.id === planItemId);
    const targetIsReopenedActive = Boolean(targetPlan?.reopenedAt && !targetPlan?.closedAt);
    const targetIsClosed =
      !targetIsReopenedActive &&
      Boolean(targetPlan && (targetPlan.isClosed || targetPlan.status === 'yopildi'));
    if (user?.role !== 'admin' && targetIsClosed) {
      showToast("Yopilgan rejani tahrirlash uchun avval uni qayta oching.");
      return;
    }
    const wasExecutedBefore = Boolean(
      targetPlan &&
        (targetPlan.lastExecutedAt ||
          (targetPlan.actionsHistory && targetPlan.actionsHistory.length > 0) ||
          (targetPlan.reopenHistory && targetPlan.reopenHistory.length > 0) ||
          targetPlan.actionDone)
    );
    const { wasClosed: reportWasClosedBefore, editContext: reportEditContextBefore } =
      resolvePlanEditContext(targetPlan);
    const result = storageService.executeDailyPlanItem(
      planItemId,
      currentUsername,
      report,
      closeDate,
      deviceMeta
    );
    if (result.success) {
      if (closeAfterSave) {
        const autoCloseReason =
          report.reportNote?.trim() || "Hisobot topshirildi va amallar to'liq yakunlandi";
        storageService.closeDailyPlanItem(
          planItemId,
          currentUsername,
          autoCloseReason,
          false,
          closeDate,
          deviceMeta
        );
      }

      const freshPlans = storageService.getDailyPlans();
      const updatedPlan = freshPlans.find((p) => p.id === planItemId) || targetPlan;
      if (updatedPlan) {
        const targetDate = getPlanDateKey(updatedPlan);
        const matchingPlans = freshPlans.filter(
          (p) => p.clientId === updatedPlan.clientId && getPlanDateKey(p) === targetDate
        );
        syncPlansBulkToFirestore(matchingPlans.length > 0 ? matchingPlans : [updatedPlan]);
      }

      const clientIdToSync = result.client?.id || updatedPlan?.clientId || targetPlan?.clientId;
      if (clientIdToSync) {
        const updatedClient = storageService.getClientById(clientIdToSync);
        if (updatedClient) {
          syncClientToFirestore(updatedClient);
          if (selectedClient?.id === clientIdToSync) {
            setSelectedClient({ ...updatedClient });
          }
        }
      }

      // Add audit log showing both plan creator and action executor
      const planCreatorLabel = targetPlan?.agentUsername ? `Reja tuzgan: @${targetPlan.agentUsername}, Amalni bajardi: @${currentUsername}. ` : '';
      let detailsText = `${planCreatorLabel}Mijoz: ${targetPlan?.clientName || ''}. Amal: ${report.actionDone}.`;
      if (report.financialAction && report.financialAction.amount > 0) {
        detailsText += ` Tushum: ${report.financialAction.amount.toLocaleString('uz-UZ')} USD (${report.financialAction.methodLabel}).`;
      }
      if (report.productsDelivered && report.productsDelivered.length > 0) {
        detailsText += ` Berilgan mahsulotlar: ${report.productsDelivered.map((p) => `${p.name} (${p.quantity} ${p.unit})`).join(', ')}.`;
      }
      if (report.productsReturned && report.productsReturned.length > 0) {
        detailsText += ` Qaytarilgan: ${report.productsReturned.map((p) => `${p.name} (${p.quantity} ${p.unit})`).join(', ')}.`;
      }
      if (closeAfterSave) {
        detailsText += ` Reja bir vaqtning o'zida yakunlanib yopildi.`;
      }

      const latestChange = updatedPlan?.changeHistory?.[0];
      addSystemLog({
        userId: currentUsername,
        userRole: user?.role || 'agent',
        actionType: closeAfterSave ? 'reja_yopish' : 'amal_bajarish',
        actionTitle: closeAfterSave
          ? `Hisobot topshirildi va reja yopildi (@${currentUsername} -> Tuzgan: @${targetPlan?.createdBy || targetPlan?.agentUsername || currentUsername})`
          : `Mijoz amali bajarildi (@${currentUsername} -> Tuzgan: @${targetPlan?.createdBy || targetPlan?.agentUsername || currentUsername}): ${report.actionDone}`,
        details: detailsText,
        metadata: {
          planAuditEvent: true,
          planId: updatedPlan?.id || planItemId,
          clientId: updatedPlan?.clientId || targetPlan?.clientId,
          clientName: updatedPlan?.clientName || targetPlan?.clientName,
          planDate: updatedPlan ? getPlanDateKey(updatedPlan) : undefined,
          originalAuthor: updatedPlan?.createdBy || targetPlan?.createdBy || targetPlan?.agentUsername,
          changeKind: wasExecutedBefore ? 'report_updated' : 'report_executed',
          wasClosed: reportWasClosedBefore,
          editContext: latestChange?.editContext || reportEditContextBefore,
          summary: latestChange?.summary || detailsText,
          changes: latestChange?.changes || [],
        },
      });

      showToast(
        closeAfterSave
          ? `Hisobot topshirildi va mijoz rejasi yopildi (@${currentUsername})!`
          : `Hisobot saqlandi (@${currentUsername}): ${report.actionDone}. Mijoz balansi yangilandi.`
      );
      setDailyPlans([...storageService.getActive24hPlans()]);
      setClients([...storageService.getClients()]);
      const updatedWh = storageService.getWarehouseProducts();
      setWarehouseProducts(updatedWh);
      syncWarehouseProductsBulkToFirestore(updatedWh);
    } else if (result.error) {
      showToast(result.error);
    }
  };

  // Handle Update Sold Products & Payment Type on an open or closed plan item
  const handleUpdateSoldProducts = (
    planItemId: string,
    data: {
      productsDelivered: ProductItem[];
      deliveryPayment?: DeliveryPaymentInfo;
      reportNote?: string;
    },
    closeAfterSave?: boolean,
    closeDate?: string
  ) => {
    if (guardOfflineMutation('Sotilgan mahsulotlarni tahrirlash')) return;
    const currentUsername = user?.username || 'agentp1';
    const deviceMeta = getClientDeviceMetaSync();
    const prevPlanForProd =
      dailyPlans.find((p) => p.id === planItemId) ||
      storageService.getDailyPlans().find((p) => p.id === planItemId);
    const prodReopenedActive = Boolean(prevPlanForProd?.reopenedAt && !prevPlanForProd?.closedAt);
    const prodIsClosed =
      !prodReopenedActive &&
      Boolean(prevPlanForProd && (prevPlanForProd.isClosed || prevPlanForProd.status === 'yopildi'));
    if (user?.role !== 'admin' && prodIsClosed) {
      showToast("Yopilgan rejani tahrirlash uchun avval uni qayta oching.");
      return;
    }
    const { wasClosed: prodWasClosedBefore, editContext: prodEditContextBefore } =
      resolvePlanEditContext(prevPlanForProd);
    const totalSalesUsd = data.productsDelivered.reduce(
      (sum, p) => sum + (p.totalPrice ?? p.quantity * p.unitPrice),
      0
    );
    const resolvedDeliveryPayment: DeliveryPaymentInfo = data.deliveryPayment || {
      paymentType: 'qarzga',
      paymentLabel: "Qarzga (Nasiya)",
      paidAmount: 0,
      debtAmount: totalSalesUsd,
      totalAmount: totalSalesUsd,
    };
    const result = storageService.updateSoldProductsOnPlanItem(
      planItemId,
      currentUsername,
      {
        productsDelivered: data.productsDelivered,
        deliveryPayment: resolvedDeliveryPayment,
        reportNote: data.reportNote,
      },
      closeDate,
      deviceMeta
    );
    if (result.success) {
      if (closeAfterSave && result.plan) {
        const autoCloseReason =
          data.reportNote?.trim() ||
          (data.productsDelivered.length > 0
            ? "Sotilgan mahsulotlar yangilandi va hisobot yopildi"
            : "Sotilgan mahsulotlar bekor qilinib omborga qaytarildi va hisobot yopildi");
        storageService.closeDailyPlanItem(
          planItemId,
          currentUsername,
          autoCloseReason,
          undefined,
          closeDate,
          deviceMeta
        );
      }

      const freshPlans = storageService.getDailyPlans();
      const finalPlan = freshPlans.find((p) => p.id === planItemId);
      if (finalPlan) {
        const targetDate = getPlanDateKey(finalPlan);
        const matchingPlans = freshPlans.filter(
          (p) => p.clientId === finalPlan.clientId && getPlanDateKey(p) === targetDate
        );
        syncPlansBulkToFirestore(matchingPlans.length > 0 ? matchingPlans : [finalPlan]);
      }

      if (result.client) {
        const freshClient = storageService.getClientById(result.client.id);
        if (freshClient) {
          syncClientToFirestore(freshClient);
          if (selectedClient?.id === freshClient.id) {
            setSelectedClient({ ...freshClient });
          }
        }
      }

      const prodSummary =
        data.productsDelivered.length > 0
          ? data.productsDelivered.map((p) => `${p.name} (${p.quantity} ${p.unit})`).join(', ')
          : "Barcha mahsulotlar olib tashlandi va omborga qaytarildi";
      const payLabel =
        resolvedDeliveryPayment.paymentLabel ||
        resolvedDeliveryPayment.paymentType ||
        "Nasiya";
      const latestProdChange = finalPlan?.changeHistory?.[0];

      addSystemLog({
        userId: currentUsername,
        userRole: user?.role || 'agent',
        actionType: 'amal_bajarish',
        actionTitle:
          data.productsDelivered.length > 0
            ? `Sotilgan mahsulotlar va to'lov turi tahrirlandi (@${currentUsername})`
            : `Sotilgan mahsulotlar bekor qilinib omborga qaytarildi (@${currentUsername})`,
        details: `Mijoz: ${result.client?.name || finalPlan?.clientName || ''}. Holat: ${prodSummary}. To'lov shakli: ${payLabel}.`,
        metadata: {
          planAuditEvent: true,
          planId: finalPlan?.id || planItemId,
          clientId: finalPlan?.clientId || result.client?.id,
          clientName: result.client?.name || finalPlan?.clientName,
          planDate: finalPlan ? getPlanDateKey(finalPlan) : undefined,
          originalAuthor: finalPlan?.createdBy || finalPlan?.agentUsername,
          changeKind: 'products_updated',
          wasClosed: prodWasClosedBefore,
          editContext: result.plan?.changeHistory?.[0]?.editContext || prodEditContextBefore,
          summary: latestProdChange?.summary || `Sotilgan mahsulotlar tahrirlandi`,
          changes: latestProdChange?.changes || [],
          reason: data.reportNote?.trim() || undefined,
        },
      });

      showToast(
        data.productsDelivered.length > 0
          ? `Sotilgan mahsulotlar va to'lov turi muvaffaqiyatli yangilandi (@${currentUsername})!`
          : `Sotilgan mahsulotlar olib tashlandi, omborga qaytarildi va mijoz balansi oldingi holatiga tiklandi!`
      );

      setDailyPlans([...storageService.getActive24hPlans()]);
      setClients([...storageService.getClients()]);
      const updatedWh = storageService.getWarehouseProducts();
      setWarehouseProducts(updatedWh);
      syncWarehouseProductsBulkToFirestore(updatedWh);
    } else if (result.error) {
      showToast(result.error);
    }
  };

  // Handle Update Financial Action (Payment) on an open or closed plan item
  const handleUpdateFinancialAction = (
    planItemId: string,
    data: {
      financialAction: NonNullable<DailyPlanItem['financialAction']>;
      reportNote?: string;
    },
    closeAfterSave?: boolean,
    closeDate?: string
  ) => {
    if (guardOfflineMutation("Moliyaviy amaliyotni tahrirlash")) return;
    const currentUsername = user?.username || 'agentp1';
    const deviceMeta = getClientDeviceMetaSync();
    const prevPlanForFin =
      dailyPlans.find((p) => p.id === planItemId) ||
      storageService.getDailyPlans().find((p) => p.id === planItemId);
    const finReopenedActive = Boolean(prevPlanForFin?.reopenedAt && !prevPlanForFin?.closedAt);
    const finIsClosed =
      !finReopenedActive &&
      Boolean(prevPlanForFin && (prevPlanForFin.isClosed || prevPlanForFin.status === 'yopildi'));
    if (user?.role !== 'admin' && finIsClosed) {
      showToast("Yopilgan rejani tahrirlash uchun avval uni qayta oching.");
      return;
    }
    const { wasClosed: finWasClosedBefore, editContext: finEditContextBefore } =
      resolvePlanEditContext(prevPlanForFin);
    const result = storageService.updateFinancialActionOnPlanItem(
      planItemId,
      currentUsername,
      data,
      closeDate,
      deviceMeta
    );
    if (result.success) {
      if (closeAfterSave && result.plan) {
        const autoCloseReason =
          data.reportNote?.trim() ||
          (data.financialAction.amount > 0
            ? "Moliyaviy amaliyot yangilandi va hisobot yopildi"
            : "Moliyaviy amaliyot bekor qilindi va hisobot yopildi");
        storageService.closeDailyPlanItem(
          planItemId,
          currentUsername,
          autoCloseReason,
          undefined,
          closeDate,
          deviceMeta
        );
      }

      const freshPlans = storageService.getDailyPlans();
      const finalPlan = freshPlans.find((p) => p.id === planItemId);
      if (finalPlan) {
        const targetDate = getPlanDateKey(finalPlan);
        const matchingPlans = freshPlans.filter(
          (p) => p.clientId === finalPlan.clientId && getPlanDateKey(p) === targetDate
        );
        syncPlansBulkToFirestore(matchingPlans.length > 0 ? matchingPlans : [finalPlan]);
      }

      if (result.client) {
        const freshClient = storageService.getClientById(result.client.id);
        if (freshClient) syncClientToFirestore(freshClient);
      }

      const latestFinChange = finalPlan?.changeHistory?.[0];
      addSystemLog({
        userId: currentUsername,
        userRole: user?.role || 'agent',
        actionType: 'amal_bajarish',
        actionTitle:
          data.financialAction.amount > 0
            ? `Moliyaviy amaliyot (to'lov) tahrirlandi (@${currentUsername})`
            : `Moliyaviy amaliyot (to'lov) olib tashlandi (@${currentUsername})`,
        details: `Mijoz: ${result.client?.name || finalPlan?.clientName || ''}. ${
          data.financialAction.amount > 0
            ? `Yangilangan to'lov: ${data.financialAction.amount.toLocaleString('uz-UZ')} USD (${data.financialAction.methodLabel}).`
            : "To'lov bekor qilindi (0 USD) va mijoz balansi oldingi holatiga qaytarildi."
        }`,
        metadata: {
          planAuditEvent: true,
          planId: finalPlan?.id || planItemId,
          clientId: finalPlan?.clientId || result.client?.id,
          clientName: result.client?.name || finalPlan?.clientName,
          planDate: finalPlan ? getPlanDateKey(finalPlan) : undefined,
          originalAuthor: finalPlan?.createdBy || finalPlan?.agentUsername,
          changeKind: 'financial_updated',
          wasClosed: finWasClosedBefore,
          editContext: result.plan?.changeHistory?.[0]?.editContext || finEditContextBefore,
          summary: latestFinChange?.summary || `Moliyaviy to'lov tahrirlandi`,
          changes: latestFinChange?.changes || [],
          reason: data.reportNote?.trim() || undefined,
        },
      });

      showToast(
        data.financialAction.amount > 0
          ? `Moliyaviy amaliyot (to'lov) muvaffaqiyatli yangilandi (@${currentUsername})!`
          : `Moliyaviy amaliyot olib tashlandi va mijoz balansi oldingi holatiga tiklandi!`
      );

      setDailyPlans([...storageService.getActive24hPlans()]);
      setClients([...storageService.getClients()]);
    } else if (result.error) {
      showToast(result.error);
    }
  };

  // Trigger Cloud Sync
  const handleTriggerSync = async () => {
    if (guardOfflineMutation('Bulut sinxronizatsiyasi')) return;
    setIsSyncing(true);
    const res = await storageService.syncWithCloud();
    storageService.invalidateAllCaches();
    setClients([...storageService.getClients()]);
    setWarehouseProducts([...storageService.getWarehouseProducts()]);
    setDailyPlans([
      ...storageService.getActive24hPlans(user?.role === 'agent' ? user.username : undefined),
    ]);
    setSystemLogs([...getLocalSystemLogs()]);
    setIsSyncing(false);
    showToast(res.message);
    setPendingSyncCount(storageService.getSyncQueue().length);
  };

  // Handle Close Plan Item (Permanent lock for agent with reason, can be with or without action)
  const handleClosePlanItem = (
    planItemId: string,
    closeReason?: string,
    closedWithoutActionOverride?: boolean,
    closeDate?: string,
    actionDoneOverride?: PlanActionType | null
  ) => {
    if (guardOfflineMutation('Rejani yopish')) return;
    const currentUsername = user?.username || 'agentp1';
    const deviceMeta = getClientDeviceMetaSync();
    const prevPlanForClose =
      dailyPlans.find((p) => p.id === planItemId) ||
      storageService.getDailyPlans().find((p) => p.id === planItemId);
    const { wasClosed: closeWasClosedBefore, editContext: closeEditContextBefore } =
      resolvePlanEditContext(prevPlanForClose);
    const reason =
      closeReason?.trim() ||
      (closedWithoutActionOverride ? 'Bajarilmasdan yopildi' : 'Amallar yakunlandi');
    const success = storageService.closeDailyPlanItem(
      planItemId,
      currentUsername,
      reason,
      closedWithoutActionOverride,
      closeDate,
      deviceMeta,
      actionDoneOverride
    );
    if (!success) {
      showToast("Sana noto'g'ri (kelajak sana) yoki shu sanada allaqachon yopilgan reja mavjud!");
      return;
    }
    if (success) {
      // 1. Darhol lokal React holatini yangilaymiz
      const freshPlans = storageService.getDailyPlans();
      setDailyPlans([...freshPlans]);
      setClients([...storageService.getClients()]);

      const updatedPlan = freshPlans.find((p) => p.id === planItemId);
      if (updatedPlan) {
        const targetDate = getPlanDateKey(updatedPlan);
        const matchingPlans = freshPlans.filter(
          (p) => p.clientId === updatedPlan.clientId && getPlanDateKey(p) === targetDate
        );
        syncPlansBulkToFirestore(matchingPlans.length > 0 ? matchingPlans : [updatedPlan]);
      }

      const targetClientId = updatedPlan?.clientId;
      if (targetClientId) {
        const updatedClient = storageService.getClientById(targetClientId);
        if (updatedClient) syncClientToFirestore(updatedClient);
      }

      const isUnperformed = Boolean(updatedPlan?.closedWithoutAction);
      const latestCloseChange = updatedPlan?.changeHistory?.[0];
      addSystemLog({
        userId: currentUsername,
        userRole: user?.role || 'agent',
        actionType: 'reja_yopish',
        actionTitle: isUnperformed
          ? `Mijoz rejasi bajarilmasdan yopildi`
          : `Mijoz rejasi bajarib yopildi`,
        details: `Reja ID: ${planItemId}. Mijoz: ${updatedPlan?.clientName || ''}. Holati: ${
          isUnperformed ? 'Bajarilmasdan yopilgan' : 'Bajarib yopilgan'
        }. Agent @${currentUsername} tomonidan yopildi. Yopilish sababi: ${reason}`,
        metadata: {
          planAuditEvent: true,
          planId: updatedPlan?.id || planItemId,
          clientId: updatedPlan?.clientId,
          clientName: updatedPlan?.clientName,
          planDate: updatedPlan ? getPlanDateKey(updatedPlan) : undefined,
          originalAuthor: updatedPlan?.createdBy || updatedPlan?.agentUsername,
          changeKind: 'closed',
          wasClosed: closeWasClosedBefore,
          editContext: latestCloseChange?.editContext || closeEditContextBefore,
          summary: latestCloseChange?.summary || `Reja yopildi (${reason})`,
          changes: latestCloseChange?.changes || [],
          reason,
        },
      });
      showToast(
        isUnperformed
          ? `Mijoz rejasi bajarilmasdan yopildi. Sabab: ${reason}`
          : `Mijoz bo'yicha reja bajarib yopildi. Sabab: ${reason}`
      );
    }
  };

  // Reopen closed plan item(s) with mandatory reason (reason visible only to Admin)
  const handleReopenPlanItems = async (planItemIds: string[], reopenReason: string) => {
    if (guardOfflineMutation('Rejani qayta ochish')) return;
    if (user?.role !== 'agent') {
      showToast('Yopilgan rejani faqat agentlar qayta ocha oladi!');
      return;
    }
    const currentUsername = user?.username || 'agentc1';
    const deviceMeta = getClientDeviceMetaSync();
    const reopenedItems = storageService.reopenDailyPlanItems(
      planItemIds,
      currentUsername,
      reopenReason,
      deviceMeta
    );
    if (reopenedItems.length > 0) {
      // 1. Darhol lokal React holatini va localStorage'ni faol rejalarga yangilaymiz
      setDailyPlans([...storageService.getActive24hPlans()]);
      setClients([...storageService.getClients()]);

      // 2. Firestore'ga barcha ochilgan rejalarni bitta atomic writeBatch bilan yozamiz
      await syncPlansBulkToFirestore(reopenedItems);

      // 3. Mijozlar audit loglarini ham bitta atomic writeBatch bilan Firestore'ga yozamiz
      const updatedClients = reopenedItems
        .map((p) => storageService.getClientById(p.clientId))
        .filter((c): c is Client => Boolean(c));
      if (updatedClients.length > 0) {
        await syncClientsBulkToFirestore(updatedClients);
      }

      const clientNames = reopenedItems.map((p) => p.clientName).join(', ');
      reopenedItems.forEach((rp) => {
        addSystemLog({
          userId: currentUsername,
          userRole: user?.role || 'agent',
          actionType: 'reja_tuzish',
          actionTitle: `Yopilgan mijoz rejasi qayta ochildi: ${rp.clientName}`,
          details: `Mijoz: ${rp.clientName} (${getPlanDateKey(rp)}). Asl qo'shgan: @${rp.createdBy || rp.agentUsername}. Qayta ochgan: @${currentUsername}. Qayta ochish izohi: ${reopenReason}`,
          metadata: {
            planAuditEvent: true,
            planId: rp.id,
            clientId: rp.clientId,
            clientName: rp.clientName,
            planDate: getPlanDateKey(rp),
            originalAuthor: rp.createdBy || rp.agentUsername,
            changeKind: 'reopened',
            wasClosed: true,
            editContext: 'reopened_after_close',
            summary: `Yopilgan reja qayta ochildi`,
            changes: rp.changeHistory?.[0]?.changes || [
              { field: 'Reja holati', before: 'Yopilgan', after: 'Qayta ochildi' },
            ],
            reason: reopenReason,
          },
        });
      });
      showToast(
        reopenedItems.length === 1
          ? `"${reopenedItems[0].clientName}" rejasi qayta ochildi!`
          : `${reopenedItems.length} ta mijoz rejasi qayta ochildi (${clientNames})!`
      );
    }
  };

  // Handle Remove Daily Plan Items (Single or Bulk) with mandatory reason
  const handleRemoveDailyPlanItems = (planItemIds: string[], reason: string) => {
    if (guardOfflineMutation("Rejadan olib tashlash")) return;
    const currentUsername = user?.username || 'agentp1';
    const filteredIds =
      user?.role === 'admin'
        ? planItemIds
        : planItemIds.filter((id) => {
            const p = dailyPlans.find((item) => item.id === id);
            return p ? !(p.isClosed || p.status === 'yopildi') : false;
          });
    if (filteredIds.length === 0) {
      showToast("Yopilgan rejadagi mijozni olib tashlab bo'lmaydi!");
      return;
    }
    const result = storageService.removeDailyPlanItems(filteredIds, currentUsername, reason);
    if (result.success && result.removedPlans.length > 0) {
      result.removedPlans.forEach((rp) => {
        deletePlanFromFirestore(rp.id);
      });
      setDailyPlans(storageService.getActive24hPlans());
      setClients(storageService.getClients());

      result.removedPlans.forEach((rp) => {
        const beforeParts: string[] = [
          `Holat: ${rp.status}`,
          `Reja amali: ${rp.actionDone || rp.plannedAction || '-'}`,
        ];
        if (rp.planNote) beforeParts.push(`Izoh: ${rp.planNote}`);
        if (rp.financialAction && rp.financialAction.amount > 0) {
          beforeParts.push(`To'lov: ${rp.financialAction.amount} USD (${rp.financialAction.methodLabel})`);
        }
        if (rp.productsDelivered && rp.productsDelivered.length > 0) {
          beforeParts.push(
            `Mahsulot: ${rp.productsDelivered.map((p) => `${p.name} (${p.quantity} ${p.unit})`).join(', ')}`
          );
        }
        const { wasClosed: remWasClosed, editContext: remEditContext } = resolvePlanEditContext(rp);
        addSystemLog({
          userId: currentUsername,
          userRole: user?.role || 'agent',
          actionType: 'reja_ochirish',
          actionTitle: `Rejadagi mijoz olib tashlandi: ${rp.clientName}`,
          details: `Mijoz: ${rp.clientName} (${getPlanDateKey(rp)}). Asl qo'shgan: @${rp.createdBy || rp.agentUsername}. Olib tashlagan: @${currentUsername}. Sabab: ${reason}`,
          metadata: {
            planAuditEvent: true,
            planId: rp.id,
            clientId: rp.clientId,
            clientName: rp.clientName,
            clientPhone: rp.clientPhone,
            planDate: getPlanDateKey(rp),
            createdAt: rp.createdAt,
            originalAuthor: rp.createdBy || rp.agentUsername,
            changeKind: 'removed',
            wasClosed: remWasClosed,
            editContext: remEditContext,
            summary: `Mijoz kunlik rejadan olib tashlandi`,
            changes: [
              {
                field: 'Rejadagi mijoz',
                before: beforeParts.join(' • '),
                after: `Rejadan olib tashlandi`,
              },
            ],
            reason,
          },
        });
      });
      showToast(
        result.removedPlans.length === 1
          ? `"${result.removedPlans[0].clientName}" rejadan olib tashlandi.`
          : `${result.removedPlans.length} ta mijoz rejadan olib tashlandi.`
      );
    }
  };

  // adminc1 Profile Management Handler
  const handleSaveManagedProfiles = (
    nextProfiles: ManagedUserProfile[],
    auditEntry: {
      actionType: string;
      actionTitle: string;
      details: string;
      metadata?: Record<string, any>;
    },
    toastText: string
  ) => {
    if (user?.username !== 'adminc1') return;
    if (guardOfflineMutation('Profil sozlamalarini saqlash')) return;
    const saved = storageService.saveManagedProfiles(nextProfiles);
    setManagedProfiles([...saved]);
    addSystemLog({
      userId: user.username,
      userRole: 'admin',
      actionType: auditEntry.actionType,
      actionTitle: auditEntry.actionTitle,
      details: auditEntry.details,
      metadata: auditEntry.metadata,
    });
    syncManagedProfilesToFirestore(saved);
    enforceActiveSessionWithProfiles(saved);
    showToast(toastText);
  };

  const handleFinalizeExpiredProfilesNow = () => {
    if (isOfflineNow()) return;
    const res = storageService.finalizeExpiredManagedProfiles();
    if (res.finalized.length > 0) {
      setManagedProfiles([...res.profiles]);
      res.finalized.forEach((fp) => {
        addSystemLog({
          userId: fp.deleteRequestedBy || 'adminc1',
          userRole: 'admin',
          actionType: 'profil_ochirildi',
          actionTitle: `Profil 12 soatlik muddat tugagach o'chirildi (@${fp.username})`,
          details: `${fp.name} (@${fp.username}, ${fp.role}) profili avtomatik o'chirildi. Barcha eski yozuvlari tizimda saqlanib qoldi.`,
          metadata: { targetUsername: fp.username },
        });
      });
      syncManagedProfilesToFirestore(res.profiles);
      enforceActiveSessionWithProfiles(res.profiles);
    }
  };

  // Login handler with audit log & device session registration
  const handleLogin = async (u: string, p: string) => {
    const res = await login(u, p);
    if (res.ok && res.user) {
      addSystemLog({
        userId: res.user.username,
        userRole: res.user.role,
        actionType: 'kirish',
        actionTitle: 'Tizimga muvaffaqiyatli kirildi',
        details: `${res.user.name} (@${res.user.username}, ${res.user.role}) tizimga kirdi`,
      });
      recordDeviceLoginSession(res.user)
        .then(() => {
          setDeviceSessions([...storageService.getDeviceSessions()]);
        })
        .catch(() => {});
    }
    return res.ok;
  };

  // Logout handler with audit log & device session close
  const handleLogout = () => {
    if (user) {
      addSystemLog({
        userId: user.username,
        userRole: user.role,
        actionType: 'chiqish',
        actionTitle: 'Tizimdan chiqildi',
        details: `${user.username} (${user.name}) tizimdan chiqdi`,
      });
      recordDeviceLogoutSession(user.username).catch(() => {});
    }
    setIsDevicesModalOpen(false);
    logout();
  };

  // If not logged in, render the Login screen
  if (!isAuthenticated || !user) {
    return (
      <LoginView
        onLogin={handleLogin}
        isLoading={isLoading}
        error={error}
        authNotice={authNotice}
        onClearNotice={clearAuthNotice}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#FAF7F7] flex flex-col selection:bg-rose-200">
      {/* Top Navbar */}
      <Navbar
        user={user}
        onLogout={handleLogout}
        onOpenAddModal={() => {
          if (!isAdmin) {
            showToast("Yangi mijozni faqatgina admin kirita oladi!");
            return;
          }
          if (guardOfflineMutation("Yangi mijoz qo'shish")) return;
          setEditingClient(null);
          setIsFormModalOpen(true);
        }}
        onOpenFirebaseModal={() => setIsFirebaseModalOpen(true)}
        onTriggerSync={handleTriggerSync}
        isSyncing={isSyncing}
        pendingSyncCount={pendingSyncCount}
        onOpenWarehouseModal={() => {
          if (guardOfflineMutation("Omborga mahsulot qo'shish")) return;
          setEditingWarehouseProduct(null);
          setIsWarehouseModalOpen(true);
        }}
        onOpenWarehouseInventoryModal={() => setIsWarehouseInventoryModalOpen(true)}
        onOpenWarehouseInflowsModal={() => setIsWarehouseInflowsModalOpen(true)}
        onOpenDevicesModal={() => setIsDevicesModalOpen(true)}
        onlineDevicesCount={currentUserOnlineDevicesCount}
        warehouseCount={warehouseProducts.length}
      />

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5">
        {/* ========================================================= */}
        {/* AGENT VIEW: SEGMENTED NAVIGATION & DEDICATED FULL VIEWS   */}
        {/* ========================================================= */}
        {isAgent && (
          <div className="space-y-4">
            {/* Top Segmented Navigation Tabs (Mobile-optimized, 100% responsive, fits without hidden tabs) */}
            <div className="bg-white rounded-2xl p-1 sm:p-1.5 border border-rose-100 shadow-xs grid grid-cols-3 sm:grid-cols-6 gap-1 w-full">
              <button
                type="button"
                onClick={() => setAgentActiveTab('reja')}
                className={`py-2 sm:py-2.5 px-1 sm:px-3 rounded-xl font-bold transition flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 cursor-pointer min-w-0 ${
                  agentActiveTab === 'reja'
                    ? 'bg-rose-700 text-white shadow-xs'
                    : 'text-neutral-700 hover:bg-rose-50/50'
                }`}
                title="Kunlik reja"
              >
                <CalendarCheck className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="text-[10px] sm:text-xs md:text-sm truncate">Reja</span>
              </button>

              <button
                type="button"
                onClick={() => setAgentActiveTab('eslatmalar')}
                className={`py-2 sm:py-2.5 px-1 sm:px-3 rounded-xl font-bold transition flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 cursor-pointer min-w-0 ${
                  agentActiveTab === 'eslatmalar'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'text-neutral-700 hover:bg-amber-50/70'
                }`}
                title="Eslatmalar"
              >
                <BellRing className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="text-[10px] sm:text-xs md:text-sm truncate">Eslatma</span>
                <span
                  className={`px-1 sm:px-1.5 py-0.2 rounded-full text-[9px] sm:text-[10px] font-bold ${
                    agentActiveTab === 'eslatmalar'
                      ? 'bg-white text-amber-800'
                      : pendingRemindersCount > 0
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-neutral-100 text-neutral-700'
                  }`}
                >
                  {pendingRemindersCount}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setAgentActiveTab('mijozlar')}
                className={`py-2 sm:py-2.5 px-1 sm:px-3 rounded-xl font-bold transition flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 cursor-pointer min-w-0 ${
                  agentActiveTab === 'mijozlar'
                    ? 'bg-rose-700 text-white shadow-xs'
                    : 'text-neutral-700 hover:bg-rose-50/50'
                }`}
                title="Mijozlar"
              >
                <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="text-[10px] sm:text-xs md:text-sm truncate">Mijozlar</span>
                <span
                  className={`px-1 sm:px-1.5 py-0.2 rounded-full text-[9px] sm:text-[10px] font-bold ${
                    agentActiveTab === 'mijozlar' ? 'bg-white text-rose-800' : 'bg-neutral-100 text-neutral-700'
                  }`}
                >
                  {clients.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setAgentActiveTab('ombor')}
                className={`py-2 sm:py-2.5 px-1 sm:px-3 rounded-xl font-bold transition flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 cursor-pointer min-w-0 ${
                  agentActiveTab === 'ombor'
                    ? 'bg-rose-700 text-white shadow-xs'
                    : 'text-neutral-700 hover:bg-rose-50/50'
                }`}
                title="Ombor jadvali"
              >
                <Warehouse className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="text-[10px] sm:text-xs md:text-sm truncate">Ombor</span>
                <span
                  className={`px-1 sm:px-1.5 py-0.2 rounded-full text-[9px] sm:text-[10px] font-bold ${
                    agentActiveTab === 'ombor' ? 'bg-white text-rose-800' : 'bg-neutral-100 text-neutral-700'
                  }`}
                >
                  {warehouseProducts.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setAgentActiveTab('amallar')}
                className={`py-2 sm:py-2.5 px-1 sm:px-3 rounded-xl font-bold transition flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 cursor-pointer min-w-0 ${
                  agentActiveTab === 'amallar'
                    ? 'bg-rose-700 text-white shadow-xs'
                    : 'text-neutral-700 hover:bg-rose-50/50'
                }`}
                title="Agent amallari va tushumlar"
              >
                <Activity className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="text-[10px] sm:text-xs md:text-sm truncate">Amallar</span>
              </button>

              <button
                type="button"
                onClick={() => setAgentActiveTab('oylik_reja')}
                className={`py-2 sm:py-2.5 px-1 sm:px-3 rounded-xl font-bold transition flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 cursor-pointer min-w-0 ${
                  agentActiveTab === 'oylik_reja'
                    ? 'bg-rose-700 text-white shadow-xs'
                    : 'text-neutral-700 hover:bg-rose-50/50'
                }`}
                title="1 oylik rejalar va jonli indikatorlar"
              >
                <Target className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="text-[10px] sm:text-xs md:text-sm truncate">Oylik</span>
              </button>
            </div>

            {/* Tab 1: Bugungi kunlik reja */}
            {agentActiveTab === 'reja' && (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                <div className="md:col-span-8 xl:col-span-9 min-w-0">
                  <AgentDailyPlanTable
                    plans={dailyPlans}
                    clients={clients}
                    onOpenCreatePlan={() => {
                      if (guardOfflineMutation('Kunlik reja tuzish')) return;
                      setIsCreatePlanOpen(true);
                    }}
                    onOpenExecuteModal={(item, editSold, editFinancial) => {
                      if (guardOfflineMutation('Rejani bajarish / tahrirlash')) return;
                      const latestPlans = storageService.getActive24hPlans();
                      const exact = latestPlans.find((p) => p.id === item.id);
                      const itemDateKey = getPlanDateKey(item);
                      const sameDateForClient = latestPlans.find(
                        (p) =>
                          p.clientId === item.clientId &&
                          getPlanDateKey(p) === itemDateKey
                      );
                      const resolved = exact || sameDateForClient || item;
                      const resolvedClosed =
                        !(resolved.reopenedAt && !resolved.closedAt) &&
                        Boolean(resolved.isClosed || resolved.status === 'yopildi');
                      const lockForAgent = user?.role !== 'admin' && resolvedClosed;
                      setExecutingPlanEditSoldMode(lockForAgent ? false : Boolean(editSold));
                      setExecutingPlanEditFinancialMode(lockForAgent ? false : Boolean(editFinancial));
                      setExecutingPlanItem(resolved);
                    }}
                    onMarkPlannedActionDone={(item) =>
                      handleSavePlanReport(item.id, {
                        actionDone: item.plannedAction || 'joyiga borildi',
                      })
                    }
                    onUpdatePlanNote={handleUpdatePlanNote}
                    onClosePlanItem={handleClosePlanItem}
                    onReopenPlanItems={handleReopenPlanItems}
                    onRemovePlanItems={handleRemoveDailyPlanItems}
                    navigationTarget={planNavigationTarget}
                  />
                </div>
                <div className="md:col-span-4 xl:col-span-3 min-w-0 md:sticky md:top-20">
                  <RejaYukXatiSection
                    plans={dailyPlans}
                    clients={clients}
                    warehouseProducts={warehouseProducts}
                  />
                </div>
              </div>
            )}

            {/* Tab 2: Eslatmalar (Faqat shu blokda Kalendar va Jadval ko'rinishida) */}
            {agentActiveTab === 'eslatmalar' && (
              <div className="space-y-4 animate-in fade-in duration-150">
                <AgentRemindersSection
                  reminders={allReminders}
                  clients={clients}
                  allPlans={dailyPlans}
                  currentAgent={user.username}
                  onToggleReminderStatus={handleToggleReminderStatus}
                  onDeleteReminder={handleDeleteReminder}
                  onExecuteClientFromReminder={handleExecuteClientFromReminder}
                  onViewClientHistory={(client) => {
                    setSelectedClient(client);
                    setIsDetailModalOpen(true);
                  }}
                />
              </div>
            )}

            {/* Tab 3: Mijozlar va hisob-kitoblar */}
            {agentActiveTab === 'mijozlar' && (
              <div className="bg-white rounded-3xl border border-rose-100 shadow-xs p-4 sm:p-6 space-y-4 animate-in fade-in duration-150">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-rose-100/70">
                  <div>
                    <h2 className="text-base sm:text-lg font-bold font-display text-neutral-900 tracking-tight">
                      Mijozlar va hisob-kitoblar
                    </h2>
                    <p className="text-xs text-neutral-500">
                      Barcha mijozlar bazasi va ularning ma'lumotlari
                    </p>
                  </div>
                </div>

                <StatsCards stats={stats} userRole={user.role} />

                <ClientTable
                  clients={clients}
                  dailyPlans={dailyPlans}
                  onOpenAddModal={() => {
                    if (!isAdmin) {
                      showToast("Yangi mijozni faqatgina admin kirita oladi!");
                      return;
                    }
                    if (guardOfflineMutation("Yangi mijoz qo'shish")) return;
                    setEditingClient(null);
                    setIsFormModalOpen(true);
                  }}
                  onViewClient={(client) => {
                    setSelectedClient(client);
                    setIsDetailModalOpen(true);
                  }}
                  onEditClient={(client) => {
                    if (guardOfflineMutation('Mijozni tahrirlash')) return;
                    setEditingClient(client);
                    setIsFormModalOpen(true);
                  }}
                  onDeleteClient={handleDeleteClient}
                  onQuickPayment={(client) => {
                    if (guardOfflineMutation("To'lov / qarz kiritish")) return;
                    setPaymentClient(client);
                    setIsPaymentModalOpen(true);
                  }}
                  userRole={user.role}
                  currentUsername={user.username}
                />
              </div>
            )}

            {/* Tab 4: Ombor jadvali */}
            {agentActiveTab === 'ombor' && (
              <div className="bg-white rounded-3xl border border-rose-100 shadow-xs p-4 sm:p-6 space-y-4 animate-in fade-in duration-150">
                <div className="pb-3 border-b border-rose-100/70 flex items-center justify-between">
                  <div>
                    <h2 className="text-base sm:text-lg font-bold font-display text-neutral-900 tracking-tight">
                      2. Ombor jadvali
                    </h2>
                    <p className="text-xs text-neutral-500">
                      Ombordagi mavjud mahsulotlar qoldig'i (faqat miqdori)
                    </p>
                  </div>
                  <span className="text-xs font-bold text-rose-800 bg-rose-50 px-2.5 py-1 rounded-lg border border-rose-200">
                    {warehouseProducts.length} xil mahsulot
                  </span>
                </div>

                <AgentWarehouseTable products={warehouseProducts} />
              </div>
            )}

            {/* Tab 4b: Agent amallari va tushumlar (4-Blok) */}
            {agentActiveTab === 'amallar' && (
              <div className="animate-in fade-in duration-150">
                <AdminDashboardAnalytics
                  clients={clients}
                  dailyPlans={dailyPlans}
                  warehouseProducts={warehouseProducts}
                  forcedBlockView="block4"
                  userRole={user.role}
                />
              </div>
            )}

            {/* Tab 5 (Oylik bo'limi): 1 oylik rejalar va jonli indikatorlar (Admin ochsa agent ham reja tuza oladi) */}
            {agentActiveTab === 'oylik_reja' && (
              <div className="space-y-4 animate-in fade-in duration-150">
                <div className="bg-white rounded-3xl border border-emerald-200/80 shadow-xs p-4 sm:p-5 flex flex-col gap-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-xs shrink-0">
                        <TrendingUp className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h2 className="text-base sm:text-lg font-bold font-display text-neutral-900 tracking-tight">
                            1 oylik rejalar bajarilish indikatori
                          </h2>
                          {agentMonthlyPlanPermission.enabled && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                              <Unlock className="w-3 h-3" />
                              Reja tuzish ruxsati ochiq
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    {(adminMonthlyIndicator.debt || adminMonthlyIndicator.product) && (
                      <div className="flex items-center gap-2 flex-wrap">
                        {adminMonthlyIndicator.debt && (
                          <button
                            type="button"
                            onClick={() => setIsDebtIndicatorOpen((prev) => !prev)}
                            className="inline-flex items-center gap-1.5 text-xs font-bold font-mono text-rose-900 bg-rose-50 hover:bg-rose-100 px-2.5 py-1 rounded-lg border border-rose-200 transition cursor-pointer"
                            title={
                              isDebtIndicatorOpen
                                ? "Qarz undirish indikatorini yashirish"
                                : "Qarz undirish indikatorini ko'rish"
                            }
                          >
                            {isDebtIndicatorOpen ? (
                              <EyeOff className="w-3.5 h-3.5 text-rose-700" />
                            ) : (
                              <Eye className="w-3.5 h-3.5 text-rose-700" />
                            )}
                            <span>
                              Qarz:{' '}
                              {isDebtIndicatorOpen
                                ? `${adminMonthlyIndicator.debt.overallPercentage}%`
                                : "Ko'rish"}
                            </span>
                          </button>
                        )}
                        {adminMonthlyIndicator.product && (
                          <button
                            type="button"
                            onClick={() => setIsProductIndicatorOpen((prev) => !prev)}
                            className="inline-flex items-center gap-1.5 text-xs font-bold font-mono text-indigo-900 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-lg border border-indigo-200 transition cursor-pointer"
                            title={
                              isProductIndicatorOpen
                                ? "Mahsulot berish indikatorini yashirish"
                                : "Mahsulot berish indikatorini ko'rish"
                            }
                          >
                            {isProductIndicatorOpen ? (
                              <EyeOff className="w-3.5 h-3.5 text-indigo-700" />
                            ) : (
                              <Eye className="w-3.5 h-3.5 text-indigo-700" />
                            )}
                            <span>
                              Mahsulot:{' '}
                              {isProductIndicatorOpen
                                ? `${adminMonthlyIndicator.product.overallPercentage}%`
                                : "Ko'rish"}
                            </span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {agentMonthlyPlanPermission.enabled && (
                    <div className="pt-2.5 border-t border-emerald-100 flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        disabled={!isOnline}
                        title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : undefined}
                        onClick={() => {
                          if (guardOfflineMutation('1 oylik qarz rejasini tuzish / tahrirlash')) return;
                          setIsCreateNewMonthlyDebtMode(!activeMonthlyPlan);
                          setIsCreateMonthlyPlanOpen(true);
                        }}
                        className="flex items-center gap-1.5 bg-amber-600 hover:bg-amber-700 active:bg-amber-800 disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none text-white px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition min-h-[38px] cursor-pointer"
                      >
                        <Target className="w-4 h-4" />
                        <span>
                          {activeMonthlyPlan
                            ? '1 oylik qarz rejasini tahrirlash'
                            : '1 oylik qarz rejasi tuzish'}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={!isOnline}
                        title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : undefined}
                        onClick={() => {
                          if (guardOfflineMutation('1 oylik mahsulot rejasini tuzish / tahrirlash')) return;
                          setIsCreateNewMonthlyProductMode(!activeMonthlyProductPlan);
                          setIsCreateMonthlyProductPlanOpen(true);
                        }}
                        className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none text-white px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition min-h-[38px] cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        <span>
                          {activeMonthlyProductPlan
                            ? '1 oylik mahsulot rejasini tahrirlash'
                            : '1 oylik mahsulot rejasi tuzish'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {!activeMonthlyPlan && !activeMonthlyProductPlan ? (
                  <div className="bg-white rounded-3xl border border-neutral-200 p-8 text-center space-y-3 shadow-xs">
                    <div className="w-12 h-12 rounded-2xl bg-neutral-100 text-neutral-400 flex items-center justify-center mx-auto">
                      <Target className="w-6 h-6" />
                    </div>
                    <h3 className="text-sm sm:text-base font-bold text-neutral-800">
                      Hozircha 1 oylik reja belgilanmagan
                    </h3>
                    <p className="text-xs text-neutral-500 max-w-md mx-auto">
                      {agentMonthlyPlanPermission.enabled
                        ? "Sizga 1 oylik reja tuzish ruxsati berilgan. Quyidagi tugmalar orqali 1 oylik qarz undirish yoki mahsulot berish rejasini tuzishingiz mumkin."
                        : "Admin tomonidan 1 oylik qarz undirish yoki mahsulot berish rejasi tuzilganda bajarilish indikatorlari shu yerda avtomatik paydo bo'ladi."}
                    </p>
                    {agentMonthlyPlanPermission.enabled && (
                      <div className="flex items-center justify-center gap-2 flex-wrap pt-1">
                        <button
                          type="button"
                          disabled={!isOnline}
                          title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : undefined}
                          onClick={() => {
                            if (guardOfflineMutation('1 oylik qarz rejasi tuzish')) return;
                            setIsCreateNewMonthlyDebtMode(true);
                            setIsCreateMonthlyPlanOpen(true);
                          }}
                          className="flex items-center gap-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none text-white px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition cursor-pointer"
                        >
                          <Target className="w-4 h-4" />
                          <span>1 oylik qarz rejasi tuzish</span>
                        </button>
                        <button
                          type="button"
                          disabled={!isOnline}
                          title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : undefined}
                          onClick={() => {
                            if (guardOfflineMutation('1 oylik mahsulot rejasi tuzish')) return;
                            setIsCreateNewMonthlyProductMode(true);
                            setIsCreateMonthlyProductPlanOpen(true);
                          }}
                          className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none text-white px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                          <span>1 oylik mahsulot rejasi tuzish</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    {/* Live Visual Indicator Cards for Agent */}
                    <div
                      className={`grid grid-cols-1 ${
                        adminMonthlyIndicator.debt && adminMonthlyIndicator.product
                          ? 'lg:grid-cols-2'
                          : ''
                      } gap-3`}
                    >
                      {activeMonthlyPlan && adminMonthlyIndicator.debt && (() => {
                        const stat = adminMonthlyIndicator.debt.targetResults[0] || {
                          targetAmount: 0,
                          collectedAmount: 0,
                          remainingAmount: 0,
                          percentage: 0,
                        };
                        const pct = Math.min(100, Math.max(0, adminMonthlyIndicator.debt.overallPercentage));
                        return (
                          <div className="p-4 rounded-2xl bg-gradient-to-br from-rose-50/80 via-white to-amber-50/50 border border-rose-200/90 shadow-xs space-y-2.5">
                            <div
                              onClick={() => setIsDebtIndicatorOpen((prev) => !prev)}
                              className="flex items-center justify-between gap-2 cursor-pointer select-none"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="w-8 h-8 rounded-xl bg-rose-700 text-white flex items-center justify-center shrink-0">
                                  <Target className="w-4 h-4" />
                                </span>
                                <div className="min-w-0">
                                  <div className="text-xs sm:text-sm font-extrabold text-neutral-900 truncate">
                                    Qarz undirish indikatori
                                  </div>
                                  <div className="text-[10.5px] text-neutral-500 font-mono">
                                    {activeMonthlyPlan.startDate} — {activeMonthlyPlan.endDate} (
                                    {adminMonthlyIndicator.debt.isExpired
                                      ? 'Yakunlangan davr'
                                      : `${adminMonthlyIndicator.debt.daysLeft} kun qoldi`}
                                    )
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {isDebtIndicatorOpen && (
                                  <span className="text-xl sm:text-2xl font-black font-mono text-rose-800">
                                    {adminMonthlyIndicator.debt.overallPercentage}%
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setIsDebtIndicatorOpen((prev) => !prev);
                                  }}
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                                    isDebtIndicatorOpen
                                      ? 'bg-white hover:bg-rose-50 text-rose-800 border-rose-200'
                                      : 'bg-rose-700 hover:bg-rose-800 text-white border-rose-700 shadow-2xs'
                                  }`}
                                  title={
                                    isDebtIndicatorOpen
                                      ? "Qarz undirish indikatorini yashirish"
                                      : "Qarz undirish indikatorini ochib ko'rish"
                                  }
                                >
                                  {isDebtIndicatorOpen ? (
                                    <>
                                      <EyeOff className="w-3.5 h-3.5" />
                                      <span>Yopish</span>
                                    </>
                                  ) : (
                                    <>
                                      <Eye className="w-3.5 h-3.5" />
                                      <span>Ochish</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            </div>

                            {isDebtIndicatorOpen && (
                              <div className="space-y-2.5 pt-1 animate-in fade-in duration-150">
                                <div className="w-full h-3 rounded-full bg-rose-100 overflow-hidden border border-rose-200/70">
                                  <div
                                    className={`h-full rounded-full transition-all duration-500 ${
                                      pct >= 100
                                        ? 'bg-emerald-600'
                                        : pct >= 60
                                          ? 'bg-amber-500'
                                          : 'bg-rose-600'
                                    }`}
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>

                                <div className="grid grid-cols-3 gap-2 text-[11px] font-mono">
                                  <div className="bg-white/90 rounded-xl px-2.5 py-1.5 border border-rose-100">
                                    <span className="text-[10px] font-sans text-neutral-500 block">Undirildi</span>
                                    <strong className="text-emerald-700 font-extrabold">
                                      {formatMoney(stat.collectedAmount)}
                                    </strong>
                                  </div>
                                  <div className="bg-white/90 rounded-xl px-2.5 py-1.5 border border-rose-100">
                                    <span className="text-[10px] font-sans text-neutral-500 block">Reja maqsad</span>
                                    <strong className="text-neutral-900 font-extrabold">
                                      {formatMoney(stat.targetAmount)}
                                    </strong>
                                  </div>
                                  <div className="bg-white/90 rounded-xl px-2.5 py-1.5 border border-rose-100">
                                    <span className="text-[10px] font-sans text-neutral-500 block">Qoldi</span>
                                    <strong className="text-rose-700 font-extrabold">
                                      {formatMoney(stat.remainingAmount)}
                                    </strong>
                                  </div>
                                </div>

                                {adminMonthlyIndicator.debt.decadeResults && (
                                  <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                                    {adminMonthlyIndicator.debt.decadeResults.map((dec) => (
                                      <div
                                        key={dec.decadeNumber}
                                        className="px-2 py-1 rounded-lg bg-white/80 border border-neutral-200/80 text-[10px] flex items-center justify-between gap-1"
                                      >
                                        <span className="text-neutral-600 font-semibold">{dec.decadeNumber}-10 kun</span>
                                        <span className="font-mono font-extrabold text-rose-800">{dec.percentage}%</span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {activeMonthlyProductPlan && adminMonthlyIndicator.product && (() => {
                        const prodProgress = adminMonthlyIndicator.product;
                        const stat = prodProgress.targetResults[0] || {
                          targetAmount: 0,
                          deliveredAmount: 0,
                          remainingAmount: 0,
                          targetQuantity: 0,
                          deliveredQuantity: 0,
                          remainingQuantity: 0,
                          percentage: 0,
                        };
                        const pct = Math.min(100, Math.max(0, prodProgress.overallPercentage));
                        const matchStats = prodProgress.plannedMatchStats;
                        const plannedList = prodProgress.plannedProductsMatchSummary || [];
                        const unplannedList = prodProgress.unplannedDeliveredProducts || [];
                        return (
                          <div className="p-4 rounded-2xl bg-gradient-to-br from-indigo-50/80 via-white to-violet-50/50 border border-indigo-200/90 shadow-xs space-y-2.5">
                            <div
                              onClick={() => setIsProductIndicatorOpen((prev) => !prev)}
                              className="flex items-center justify-between gap-2 cursor-pointer select-none"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                                  <Package className="w-4 h-4" />
                                </span>
                                <div className="min-w-0">
                                  <div className="text-xs sm:text-sm font-extrabold text-neutral-900 truncate">
                                    Mahsulot berish indikatori
                                  </div>
                                  <div className="text-[10.5px] text-neutral-500 font-mono">
                                    {activeMonthlyProductPlan.startDate} — {activeMonthlyProductPlan.endDate} ({prodProgress.daysLeft} kun qoldi)
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {isProductIndicatorOpen && (
                                  <span className="text-xl sm:text-2xl font-black font-mono text-indigo-800">
                                    {prodProgress.overallPercentage}%
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setIsProductIndicatorOpen((prev) => !prev);
                                  }}
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                                    isProductIndicatorOpen
                                      ? 'bg-white hover:bg-indigo-50 text-indigo-800 border-indigo-200'
                                      : 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600 shadow-2xs'
                                  }`}
                                  title={
                                    isProductIndicatorOpen
                                      ? "Mahsulot berish indikatorini yashirish"
                                      : "Mahsulot berish indikatorini ochib ko'rish"
                                  }
                                >
                                  {isProductIndicatorOpen ? (
                                    <>
                                      <EyeOff className="w-3.5 h-3.5" />
                                      <span>Yopish</span>
                                    </>
                                  ) : (
                                    <>
                                      <Eye className="w-3.5 h-3.5" />
                                      <span>Ochish</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            </div>

                            {isProductIndicatorOpen && (
                              <div className="space-y-2.5 pt-1 animate-in fade-in duration-150">
                                <div className="w-full h-3 rounded-full bg-indigo-100 overflow-hidden border border-indigo-200/70">
                                  <div
                                    className={`h-full rounded-full transition-all duration-500 ${
                                      pct >= 100
                                        ? 'bg-emerald-600'
                                        : pct >= 60
                                          ? 'bg-indigo-600'
                                          : 'bg-violet-600'
                                    }`}
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>

                                <div className="grid grid-cols-3 gap-2 text-[11px] font-mono">
                                  <div className="bg-white/90 rounded-xl px-2.5 py-1.5 border border-indigo-100">
                                    <span className="text-[10px] font-sans text-neutral-500 block">Berildi</span>
                                    <strong className="text-emerald-700 font-extrabold block">
                                      {formatNumber(stat.deliveredQuantity ?? 0)} dona
                                    </strong>
                                    <span className="text-[10px] text-neutral-500">
                                      {formatMoney(stat.deliveredAmount)}
                                    </span>
                                  </div>
                                  <div className="bg-white/90 rounded-xl px-2.5 py-1.5 border border-indigo-100">
                                    <span className="text-[10px] font-sans text-neutral-500 block">Reja maqsad</span>
                                    <strong className="text-neutral-900 font-extrabold block">
                                      {formatNumber(stat.targetQuantity ?? 0)} dona
                                    </strong>
                                    <span className="text-[10px] text-neutral-500">
                                      {formatMoney(stat.targetAmount)}
                                    </span>
                                  </div>
                                  <div className="bg-white/90 rounded-xl px-2.5 py-1.5 border border-indigo-100">
                                    <span className="text-[10px] font-sans text-neutral-500 block">Qoldi</span>
                                    <strong className="text-indigo-700 font-extrabold block">
                                      {formatNumber(stat.remainingQuantity ?? 0)} dona
                                    </strong>
                                    <span className="text-[10px] text-neutral-500">
                                      {formatMoney(stat.remainingAmount)}
                                    </span>
                                  </div>
                                </div>

                                {/* Rejadagi mahsulotlarga moslik */}
                                <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200/80 space-y-1.5">
                                  <div className="flex items-center justify-between gap-2 text-[11px]">
                                    <span className="font-extrabold text-emerald-950">
                                      Rejadagi mahsulotlarga moslik:
                                    </span>
                                    <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white font-mono font-extrabold text-[10px]">
                                      {matchStats?.matchPercentage ?? 0}% ({formatNumber(matchStats?.totalMatchedQty ?? 0)} / {formatNumber(matchStats?.totalPlannedQty ?? 0)} dona)
                                    </span>
                                  </div>
                                  {plannedList.length > 0 ? (
                                    <div className="space-y-1 max-h-28 overflow-y-auto pr-0.5">
                                      {plannedList.map((pm) => (
                                        <div
                                          key={pm.key}
                                          className="flex items-center justify-between gap-2 text-[10.5px] bg-white/90 px-2 py-1 rounded-lg border border-emerald-100"
                                        >
                                          <span className="font-semibold text-neutral-800 truncate" title={pm.productName}>
                                            {pm.productName}
                                          </span>
                                          <span className="font-mono font-bold text-emerald-800 shrink-0">
                                            {formatNumber(pm.deliveredQty)}/{formatNumber(pm.plannedQty)} {pm.unit} ({pm.matchPercentage}%)
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    <div className="text-[10.5px] text-neutral-500 italic">
                                      Rejada aniq mahsulot belgilanmagan
                                    </div>
                                  )}
                                </div>

                                {/* Rejadan tashqari yana nimalar berilgani */}
                                <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200/80 space-y-1.5">
                                  <div className="flex items-center justify-between gap-2 text-[11px]">
                                    <span className="font-extrabold text-amber-950">
                                      Yana berilgan (rejadan tashqari):
                                    </span>
                                    <span className="px-2 py-0.5 rounded-full bg-amber-600 text-white font-mono font-extrabold text-[10px]">
                                      {unplannedList.length} tur • {formatNumber(prodProgress.totalUnplannedQty ?? 0)} dona
                                    </span>
                                  </div>
                                  {unplannedList.length > 0 ? (
                                    <div className="space-y-1 max-h-28 overflow-y-auto pr-0.5">
                                      {unplannedList.map((u) => (
                                        <div
                                          key={u.key}
                                          className="flex items-center justify-between gap-2 text-[10.5px] bg-white/90 px-2 py-1 rounded-lg border border-amber-100"
                                        >
                                          <span className="font-semibold text-neutral-800 truncate" title={u.productName}>
                                            {u.productName}
                                          </span>
                                          <span className="font-mono font-bold text-amber-900 shrink-0">
                                            {formatNumber(u.quantity)} {u.unit} ({formatMoney(u.totalPrice)})
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    <div className="text-[10.5px] text-neutral-500 italic">
                                      Rejadan tashqari boshqa mahsulot berilmagan
                                    </div>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>

                    {/* Detailed Plan Breakdowns (Editable if admin granted permission) */}
                    {activeMonthlyPlan && (
                      <MonthlyPlanProgressCard
                        plan={activeMonthlyPlan}
                        clients={clients}
                        dailyPlans={dailyPlans}
                        precomputedProgress={adminMonthlyIndicator.debt}
                        userRole={user.role}
                        currentUsername={user.username}
                        onOpenCreatePlan={
                          agentMonthlyPlanPermission.enabled
                            ? () => {
                                if (guardOfflineMutation('1 oylik qarz rejasini tahrirlash')) return;
                                setIsCreateNewMonthlyDebtMode(false);
                                setIsCreateMonthlyPlanOpen(true);
                              }
                            : undefined
                        }
                      />
                    )}

                    {activeMonthlyProductPlan && (
                      <MonthlyProductPlanProgressCard
                        plan={activeMonthlyProductPlan}
                        clients={clients}
                        dailyPlans={dailyPlans}
                        precomputedProgress={adminMonthlyIndicator.product}
                        canEdit={agentMonthlyPlanPermission.enabled}
                        userRole={user.role}
                        currentUsername={user.username}
                        onOpenCreatePlan={
                          agentMonthlyPlanPermission.enabled
                            ? () => {
                                if (guardOfflineMutation('1 oylik mahsulot rejasini tahrirlash')) return;
                                setIsCreateNewMonthlyProductMode(false);
                                setIsCreateMonthlyProductPlanOpen(true);
                              }
                            : undefined
                        }
                      />
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* ========================================================= */}
        {/* ADMIN VIEW: CHAPDAN O'NGGA GORIZONTAL TABLAR VA KONTENT   */}
        {/* ========================================================= */}
        {isAdmin && (() => {
          const effectiveAdminTab =
            user.username !== 'adminc1' &&
            (adminActiveTab === 'loglar' || adminActiveTab === 'profillar')
              ? 'oylik_reja'
              : adminActiveTab;
          const activeProfilesCount = managedProfiles.filter(
            (p) => p.status !== 'deleted'
          ).length;

          return (
            <div className="space-y-4">
              {/* Top Horizontal Segmented Tabs (Left to Right) */}
              <div className="bg-white rounded-2xl p-1.5 border border-rose-100 shadow-xs flex items-center gap-1 sm:gap-1.5 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setAdminActiveTab('oylik_reja')}
                  className={`flex-1 min-w-fit px-3 py-2 sm:py-2.5 rounded-xl font-bold transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    effectiveAdminTab === 'oylik_reja'
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-neutral-700 hover:bg-amber-50/70'
                  }`}
                  title="1 oylik reja va jonli indikatorlar"
                >
                  <Target className="w-4 h-4 shrink-0" />
                  <span className="text-xs sm:text-[13px]">1 oylik reja</span>
                </button>

                <button
                  type="button"
                  onClick={() => setAdminActiveTab('mijozlar')}
                  className={`flex-1 min-w-fit px-3 py-2 sm:py-2.5 rounded-xl font-bold transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    effectiveAdminTab === 'mijozlar'
                      ? 'bg-rose-700 text-white shadow-xs'
                      : 'text-neutral-700 hover:bg-rose-50/60'
                  }`}
                  title="Mijozlar ro'yxati va mahsulotlar berilishi"
                >
                  <Users className="w-4 h-4 shrink-0" />
                  <span className="text-xs sm:text-[13px]">Mijozlar ro&apos;yxati</span>
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                      effectiveAdminTab === 'mijozlar'
                        ? 'bg-white text-rose-800'
                        : 'bg-rose-100 text-rose-800'
                    }`}
                  >
                    {clients.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setAdminActiveTab('tahlil')}
                  className={`flex-1 min-w-fit px-3 py-2 sm:py-2.5 rounded-xl font-bold transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    effectiveAdminTab === 'tahlil'
                      ? 'bg-rose-700 text-white shadow-xs'
                      : 'text-neutral-700 hover:bg-rose-50/60'
                  }`}
                  title="Tahliliy jadvallar"
                >
                  <BarChart3 className="w-4 h-4 shrink-0" />
                  <span className="text-xs sm:text-[13px]">Tahliliy jadvallar</span>
                </button>

                <button
                  type="button"
                  onClick={() => setAdminActiveTab('rejalar')}
                  className={`flex-1 min-w-fit px-3 py-2 sm:py-2.5 rounded-xl font-bold transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    effectiveAdminTab === 'rejalar'
                      ? 'bg-rose-700 text-white shadow-xs'
                      : 'text-neutral-700 hover:bg-rose-50/60'
                  }`}
                  title="Agentlar rejasi va hisobotlari"
                >
                  <CalendarCheck className="w-4 h-4 shrink-0" />
                  <span className="text-xs sm:text-[13px]">Agentlar rejasi</span>
                </button>

                <button
                  type="button"
                  onClick={() => setAdminActiveTab('eslatmalar')}
                  className={`flex-1 min-w-fit px-3 py-2 sm:py-2.5 rounded-xl font-bold transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    effectiveAdminTab === 'eslatmalar'
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-neutral-700 hover:bg-amber-50/70'
                  }`}
                  title="Agentlar eslatmalari va kalendar"
                >
                  <BellRing className="w-4 h-4 shrink-0" />
                  <span className="text-xs sm:text-[13px]">Eslatmalar</span>
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                      effectiveAdminTab === 'eslatmalar'
                        ? 'bg-white text-amber-800'
                        : pendingRemindersCount > 0
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-neutral-100 text-neutral-700'
                    }`}
                  >
                    {pendingRemindersCount}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setAdminActiveTab('taqqoslash')}
                  className={`flex-1 min-w-fit px-3 py-2 sm:py-2.5 rounded-xl font-bold transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    effectiveAdminTab === 'taqqoslash'
                      ? 'bg-neutral-900 text-white shadow-xs'
                      : 'text-neutral-700 hover:bg-neutral-100'
                  }`}
                  title="Excel va baza taqqoslash"
                >
                  <FileSpreadsheet className="w-4 h-4 shrink-0" />
                  <span className="text-xs sm:text-[13px]">Taqqoslash</span>
                </button>

                {user.username === 'adminc1' && (
                  <button
                    type="button"
                    onClick={() => setAdminActiveTab('loglar')}
                    className={`flex-1 min-w-fit px-3 py-2 sm:py-2.5 rounded-xl font-bold transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      effectiveAdminTab === 'loglar'
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-neutral-700 hover:bg-slate-100'
                    }`}
                    title="Tizim amallari va audit loglari"
                  >
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span className="text-xs sm:text-[13px]">Audit loglar</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                        effectiveAdminTab === 'loglar'
                          ? 'bg-white text-slate-900'
                          : 'bg-slate-100 text-slate-800'
                      }`}
                    >
                      {systemLogs.length}
                    </span>
                  </button>
                )}

                {user.username === 'adminc1' && (
                  <button
                    type="button"
                    onClick={() => setAdminActiveTab('profillar')}
                    className={`flex-1 min-w-fit px-3 py-2 sm:py-2.5 rounded-xl font-bold transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      effectiveAdminTab === 'profillar'
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-neutral-700 hover:bg-slate-100'
                    }`}
                    title="Foydalanuvchilar va profillar boshqaruvi"
                  >
                    <UserCog className="w-4 h-4 shrink-0" />
                    <span className="text-xs sm:text-[13px]">Profillar</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                        effectiveAdminTab === 'profillar'
                          ? 'bg-white text-slate-900'
                          : 'bg-slate-100 text-slate-800'
                      }`}
                    >
                      {activeProfilesCount}
                    </span>
                  </button>
                )}
              </div>

              {/* Tab 1: 1 oylik reja tuzish + Jonli indikatorlar */}
              {effectiveAdminTab === 'oylik_reja' && (
                <div className="space-y-4 animate-in fade-in duration-150">
                  <section className="bg-white rounded-3xl border border-amber-200 shadow-xs overflow-hidden transition-all duration-200">
                    <div
                      onClick={() => setIsAdminMonthlyCreateOpen((prev) => !prev)}
                      className={`p-5 sm:p-6 flex items-center justify-between gap-4 cursor-pointer hover:bg-amber-50/40 transition select-none bg-gradient-to-r from-amber-50/50 via-white to-white ${
                        isAdminMonthlyCreateOpen ? 'border-b border-amber-100' : ''
                      }`}
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="w-10 h-10 rounded-2xl bg-amber-600 text-white font-bold font-display flex items-center justify-center text-base shadow-xs shrink-0">
                          <Target className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <h2 className="text-base sm:text-lg font-bold font-display text-neutral-900 tracking-tight">
                            1 oylik reja tuzish
                          </h2>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setIsAdminMonthlyCreateOpen((prev) => !prev);
                        }}
                        className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition min-h-[40px] shrink-0 cursor-pointer ${
                          isAdminMonthlyCreateOpen
                            ? 'bg-neutral-100 text-neutral-800 hover:bg-neutral-200'
                            : 'bg-amber-600 text-white hover:bg-amber-700 shadow-xs'
                        }`}
                      >
                        {isAdminMonthlyCreateOpen ? (
                          <>
                            <ChevronUp className="w-4 h-4" />
                            <span>Yopish</span>
                          </>
                        ) : (
                          <>
                            <ChevronDown className="w-4 h-4" />
                            <span>Ochish</span>
                          </>
                        )}
                      </button>
                    </div>

                    {isAdminMonthlyCreateOpen && (
                      <div className="p-5 sm:p-6 space-y-4 animate-in fade-in duration-150">
                        {/* Admin Toggle: Agentlarga 1 oylik qarzdorlik va mahsulot rejasi tuzish ruxsatini ochish / o'chirish */}
                        <div
                          className={`p-3.5 sm:p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                            agentMonthlyPlanPermission.enabled
                              ? 'bg-emerald-50/80 border-emerald-200'
                              : 'bg-neutral-50 border-neutral-200'
                          }`}
                        >
                          <div className="flex items-start sm:items-center gap-3">
                            <div
                              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                                agentMonthlyPlanPermission.enabled
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-neutral-200 text-neutral-600'
                              }`}
                            >
                              {agentMonthlyPlanPermission.enabled ? (
                                <Unlock className="w-4 h-4" />
                              ) : (
                                <Lock className="w-4 h-4" />
                              )}
                            </div>
                            <div>
                              <div className="text-xs sm:text-sm font-extrabold text-neutral-900">
                                Agentlarga 1 oylik qarz va mahsulot rejasi tuzish ruxsati
                              </div>
                              <p className="text-[11px] sm:text-xs text-neutral-600 mt-0.5">
                                {agentMonthlyPlanPermission.enabled
                                  ? "Hozir OCHIQ — agentlar ham 1 oylik qarz undirish va mahsulot berish rejasini tuza oladi va tahrirlay oladi."
                                  : "Hozir YOPIQ — agentlar faqat indikatorlarni ko'ra oladi, reja tuza olmaydi."}
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={!isOnline}
                            title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : undefined}
                            onClick={handleToggleAgentMonthlyPlanPermission}
                            className={`flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition min-h-[40px] shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none ${
                              agentMonthlyPlanPermission.enabled
                                ? 'bg-rose-600 hover:bg-rose-700 active:bg-rose-800 text-white'
                                : 'bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white'
                            }`}
                          >
                            {agentMonthlyPlanPermission.enabled ? (
                              <>
                                <Lock className="w-4 h-4" />
                                <span>Agentlardan o&apos;chirish</span>
                              </>
                            ) : (
                              <>
                                <Unlock className="w-4 h-4" />
                                <span>Agentga ochish</span>
                              </>
                            )}
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-3 flex-wrap">
                          <div className="flex items-center gap-2 flex-wrap text-xs text-neutral-600">
                            {activeMonthlyPlan && (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 text-amber-900 border border-amber-200 font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5 text-amber-700" />
                                <span>Qarz rejasi faol ({activeMonthlyPlan.startDate} — {activeMonthlyPlan.endDate})</span>
                                <button
                                  type="button"
                                  disabled={!isOnline}
                                  onClick={() => {
                                    if (guardOfflineMutation("1 oylik qarz rejasini o'chirish")) return;
                                    setMonthlyPlanToDelete(activeMonthlyPlan);
                                  }}
                                  className="ml-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-rose-100 hover:bg-rose-600 text-rose-700 hover:text-white disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none text-[10.5px] font-bold transition cursor-pointer"
                                  title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : "1 oylik qarz undirish rejasini bazadan butunlay o'chirish"}
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>O&apos;chirish</span>
                                </button>
                              </span>
                            )}
                            {activeMonthlyProductPlan && (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-900 border border-indigo-200 font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5 text-indigo-700" />
                                <span>Mahsulot rejasi faol ({activeMonthlyProductPlan.startDate} — {activeMonthlyProductPlan.endDate})</span>
                                <button
                                  type="button"
                                  disabled={!isOnline}
                                  onClick={() => {
                                    if (guardOfflineMutation("1 oylik mahsulot rejasini o'chirish")) return;
                                    setMonthlyPlanToDelete(activeMonthlyProductPlan);
                                  }}
                                  className="ml-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-rose-100 hover:bg-rose-600 text-rose-700 hover:text-white disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none text-[10.5px] font-bold transition cursor-pointer"
                                  title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : "1 oylik mahsulot berish rejasini bazadan butunlay o'chirish"}
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>O&apos;chirish</span>
                                </button>
                              </span>
                            )}
                            {!activeMonthlyPlan && !activeMonthlyProductPlan && (
                              <span className="text-neutral-500">
                                Reja tuzilgandan so&apos;ng jonli bajarilish indikatori shu yerda avtomatik paydo bo&apos;ladi.
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              disabled={!isOnline}
                              title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : undefined}
                              onClick={() => {
                                if (guardOfflineMutation('1 oylik qarz rejasi tuzish')) return;
                                setIsCreateNewMonthlyDebtMode(true);
                                setIsCreateMonthlyPlanOpen(true);
                              }}
                              className="flex items-center gap-1.5 bg-amber-600 hover:bg-amber-700 active:bg-amber-800 disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none text-white px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition min-h-[38px] cursor-pointer"
                            >
                              <Target className="w-4 h-4" />
                              <span>1 oylik qarz rejasi tuzish</span>
                            </button>
                            <button
                              type="button"
                              disabled={!isOnline}
                              title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : undefined}
                              onClick={() => {
                                if (guardOfflineMutation('1 oylik mahsulot rejasi tuzish')) return;
                                setIsCreateNewMonthlyProductMode(true);
                                setIsCreateMonthlyProductPlanOpen(true);
                              }}
                              className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none text-white px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition min-h-[38px] cursor-pointer"
                            >
                              <Plus className="w-4 h-4" />
                              <span>1 oylik mahsulot rejasi tuzish</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </section>

                  {/* 1 OYLIK REJALAR JONLI INDIKATORI */}
                  {(activeMonthlyPlan || activeMonthlyProductPlan) && (
                    <section className="bg-white rounded-3xl border border-emerald-200 shadow-xs overflow-hidden transition-all duration-200">
                      <div
                        onClick={() => setIsAdminMonthlyIndicatorOpen(!isAdminMonthlyIndicatorOpen)}
                        className="p-5 sm:p-6 flex items-center justify-between gap-4 cursor-pointer hover:bg-emerald-50/35 transition select-none"
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div className="w-10 h-10 rounded-2xl bg-emerald-600 text-white font-bold flex items-center justify-center shadow-xs shrink-0">
                            <TrendingUp className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h2 className="text-base sm:text-lg font-bold font-display text-neutral-900 tracking-tight">
                                1 oylik rejalar bajarilish indikatori
                              </h2>
                              {adminMonthlyIndicator.debt && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setIsAdminMonthlyIndicatorOpen(true);
                                    setIsDebtIndicatorOpen((prev) => !prev);
                                  }}
                                  className="inline-flex items-center gap-1.5 text-[11px] font-bold font-mono text-rose-900 bg-rose-50 hover:bg-rose-100 px-2 py-0.5 rounded-md border border-rose-200 transition cursor-pointer"
                                  title={
                                    isDebtIndicatorOpen
                                      ? "Qarz undirish indikatorini yashirish"
                                      : "Qarz undirish indikatorini ko'rish"
                                  }
                                >
                                  {isDebtIndicatorOpen ? (
                                    <EyeOff className="w-3 h-3 text-rose-700" />
                                  ) : (
                                    <Eye className="w-3 h-3 text-rose-700" />
                                  )}
                                  <span>
                                    Qarz:{' '}
                                    {isDebtIndicatorOpen
                                      ? `${adminMonthlyIndicator.debt.overallPercentage}%`
                                      : "Ko'rish"}
                                  </span>
                                </button>
                              )}
                              {adminMonthlyIndicator.product && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setIsAdminMonthlyIndicatorOpen(true);
                                    setIsProductIndicatorOpen((prev) => !prev);
                                  }}
                                  className="inline-flex items-center gap-1.5 text-[11px] font-bold font-mono text-indigo-900 bg-indigo-50 hover:bg-indigo-100 px-2 py-0.5 rounded-md border border-indigo-200 transition cursor-pointer"
                                  title={
                                    isProductIndicatorOpen
                                      ? "Mahsulot berish indikatorini yashirish"
                                      : "Mahsulot berish indikatorini ko'rish"
                                  }
                                >
                                  {isProductIndicatorOpen ? (
                                    <EyeOff className="w-3 h-3 text-indigo-700" />
                                  ) : (
                                    <Eye className="w-3 h-3 text-indigo-700" />
                                  )}
                                  <span>
                                    Mahsulot:{' '}
                                    {isProductIndicatorOpen
                                      ? `${adminMonthlyIndicator.product.overallPercentage}%`
                                      : "Ko'rish"}
                                  </span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setIsAdminMonthlyIndicatorOpen(!isAdminMonthlyIndicatorOpen);
                            }}
                            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition min-h-[40px] cursor-pointer ${
                              isAdminMonthlyIndicatorOpen
                                ? 'bg-neutral-100 text-neutral-800 hover:bg-neutral-200'
                                : 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-xs'
                            }`}
                          >
                            {isAdminMonthlyIndicatorOpen ? (
                              <>
                                <ChevronUp className="w-4 h-4" />
                                <span>Yopish</span>
                              </>
                            ) : (
                              <>
                                <ChevronDown className="w-4 h-4" />
                                <span>Ochish</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {isAdminMonthlyIndicatorOpen && (
                        <div className="p-5 sm:p-6 pt-0 border-t border-emerald-100 space-y-4 animate-in fade-in duration-150">
                          <div
                            className={`pt-4 grid grid-cols-1 ${
                              adminMonthlyIndicator.debt && adminMonthlyIndicator.product
                                ? 'lg:grid-cols-2'
                                : ''
                            } gap-3`}
                          >
                            {activeMonthlyPlan && adminMonthlyIndicator.debt && (() => {
                              const stat = adminMonthlyIndicator.debt.targetResults[0] || {
                                targetAmount: 0,
                                collectedAmount: 0,
                                remainingAmount: 0,
                                percentage: 0,
                              };
                              const pct = Math.min(100, Math.max(0, adminMonthlyIndicator.debt.overallPercentage));
                              return (
                                <div className="p-4 rounded-2xl bg-gradient-to-br from-rose-50/80 via-white to-amber-50/50 border border-rose-200/90 space-y-2.5">
                                  <div
                                    onClick={() => setIsDebtIndicatorOpen((prev) => !prev)}
                                    className="flex items-center justify-between gap-2 cursor-pointer select-none"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span className="w-8 h-8 rounded-xl bg-rose-700 text-white flex items-center justify-center shrink-0">
                                        <Target className="w-4 h-4" />
                                      </span>
                                      <div className="min-w-0">
                                        <div className="text-xs sm:text-sm font-extrabold text-neutral-900 truncate">
                                          Qarz undirish indikatori
                                        </div>
                                        <div className="text-[10.5px] text-neutral-500 font-mono">
                                          {activeMonthlyPlan.startDate} — {activeMonthlyPlan.endDate} (
                                          {adminMonthlyIndicator.debt.isExpired
                                            ? 'Yakunlangan davr'
                                            : `${adminMonthlyIndicator.debt.daysLeft} kun qoldi`}
                                          )
                                        </div>
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                      {isDebtIndicatorOpen && (
                                        <span className="text-xl sm:text-2xl font-black font-mono text-rose-800">
                                          {adminMonthlyIndicator.debt.overallPercentage}%
                                        </span>
                                      )}
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setIsDebtIndicatorOpen((prev) => !prev);
                                        }}
                                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                                          isDebtIndicatorOpen
                                            ? 'bg-white hover:bg-rose-50 text-rose-800 border-rose-200'
                                            : 'bg-rose-700 hover:bg-rose-800 text-white border-rose-700 shadow-2xs'
                                        }`}
                                        title={
                                          isDebtIndicatorOpen
                                            ? "Qarz undirish indikatorini yashirish"
                                            : "Qarz undirish indikatorini ochib ko'rish"
                                        }
                                      >
                                        {isDebtIndicatorOpen ? (
                                          <>
                                            <EyeOff className="w-3.5 h-3.5" />
                                            <span>Yopish</span>
                                          </>
                                        ) : (
                                          <>
                                            <Eye className="w-3.5 h-3.5" />
                                            <span>Ochish</span>
                                          </>
                                        )}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={!isOnline}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          if (guardOfflineMutation("1 oylik qarz rejasini o'chirish")) return;
                                          setMonthlyPlanToDelete(activeMonthlyPlan);
                                        }}
                                        className="p-1.5 rounded-lg bg-rose-100 hover:bg-rose-600 text-rose-700 hover:text-white disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none transition cursor-pointer"
                                        title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : "1 oylik qarz undirish rejasini bazadan butunlay o'chirish"}
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    </div>
                                  </div>

                                  {isDebtIndicatorOpen && (
                                    <div className="space-y-2.5 pt-1 animate-in fade-in duration-150">
                                      <div className="w-full h-3 rounded-full bg-rose-100 overflow-hidden border border-rose-200/70">
                                        <div
                                          className={`h-full rounded-full transition-all duration-500 ${
                                            pct >= 100
                                              ? 'bg-emerald-600'
                                              : pct >= 60
                                                ? 'bg-amber-500'
                                                : 'bg-rose-600'
                                          }`}
                                          style={{ width: `${pct}%` }}
                                        />
                                      </div>

                                      <div className="grid grid-cols-3 gap-2 text-[11px] font-mono">
                                        <div className="bg-white/90 rounded-xl px-2.5 py-1.5 border border-rose-100">
                                          <span className="text-[10px] font-sans text-neutral-500 block">Undirildi</span>
                                          <strong className="text-emerald-700 font-extrabold">
                                            {formatMoney(stat.collectedAmount)}
                                          </strong>
                                        </div>
                                        <div className="bg-white/90 rounded-xl px-2.5 py-1.5 border border-rose-100">
                                          <span className="text-[10px] font-sans text-neutral-500 block">Reja maqsad</span>
                                          <strong className="text-neutral-900 font-extrabold">
                                            {formatMoney(stat.targetAmount)}
                                          </strong>
                                        </div>
                                        <div className="bg-white/90 rounded-xl px-2.5 py-1.5 border border-rose-100">
                                          <span className="text-[10px] font-sans text-neutral-500 block">Qoldi</span>
                                          <strong className="text-rose-700 font-extrabold">
                                            {formatMoney(stat.remainingAmount)}
                                          </strong>
                                        </div>
                                      </div>

                                      {adminMonthlyIndicator.debt.decadeResults && (
                                        <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                                          {adminMonthlyIndicator.debt.decadeResults.map((dec) => (
                                            <div
                                              key={dec.decadeNumber}
                                              className="px-2 py-1 rounded-lg bg-white/80 border border-neutral-200/80 text-[10px] flex items-center justify-between gap-1"
                                            >
                                              <span className="text-neutral-600 font-semibold">{dec.decadeNumber}-10 kun</span>
                                              <span className="font-mono font-extrabold text-rose-800">{dec.percentage}%</span>
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}

                            {activeMonthlyProductPlan && adminMonthlyIndicator.product && (() => {
                              const prodProgress = adminMonthlyIndicator.product;
                              const stat = prodProgress.targetResults[0] || {
                                targetAmount: 0,
                                deliveredAmount: 0,
                                remainingAmount: 0,
                                targetQuantity: 0,
                                deliveredQuantity: 0,
                                remainingQuantity: 0,
                                percentage: 0,
                              };
                              const pct = Math.min(100, Math.max(0, prodProgress.overallPercentage));
                              const matchStats = prodProgress.plannedMatchStats;
                              const plannedList = prodProgress.plannedProductsMatchSummary || [];
                              const unplannedList = prodProgress.unplannedDeliveredProducts || [];
                              return (
                                <div className="p-4 rounded-2xl bg-gradient-to-br from-indigo-50/80 via-white to-violet-50/50 border border-indigo-200/90 space-y-2.5">
                                  <div
                                    onClick={() => setIsProductIndicatorOpen((prev) => !prev)}
                                    className="flex items-center justify-between gap-2 cursor-pointer select-none"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                                        <Package className="w-4 h-4" />
                                      </span>
                                      <div className="min-w-0">
                                        <div className="text-xs sm:text-sm font-extrabold text-neutral-900 truncate">
                                          Mahsulot berish indikatori
                                        </div>
                                        <div className="text-[10.5px] text-neutral-500 font-mono">
                                          {activeMonthlyProductPlan.startDate} — {activeMonthlyProductPlan.endDate} ({prodProgress.daysLeft} kun qoldi)
                                        </div>
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                      {isProductIndicatorOpen && (
                                        <span className="text-xl sm:text-2xl font-black font-mono text-indigo-800">
                                          {prodProgress.overallPercentage}%
                                        </span>
                                      )}
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setIsProductIndicatorOpen((prev) => !prev);
                                        }}
                                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                                          isProductIndicatorOpen
                                            ? 'bg-white hover:bg-indigo-50 text-indigo-800 border-indigo-200'
                                            : 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600 shadow-2xs'
                                        }`}
                                        title={
                                          isProductIndicatorOpen
                                            ? "Mahsulot berish indikatorini yashirish"
                                            : "Mahsulot berish indikatorini ochib ko'rish"
                                        }
                                      >
                                        {isProductIndicatorOpen ? (
                                          <>
                                            <EyeOff className="w-3.5 h-3.5" />
                                            <span>Yopish</span>
                                          </>
                                        ) : (
                                          <>
                                            <Eye className="w-3.5 h-3.5" />
                                            <span>Ochish</span>
                                          </>
                                        )}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={!isOnline}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          if (guardOfflineMutation("1 oylik mahsulot rejasini o'chirish")) return;
                                          setMonthlyPlanToDelete(activeMonthlyProductPlan);
                                        }}
                                        className="p-1.5 rounded-lg bg-rose-100 hover:bg-rose-600 text-rose-700 hover:text-white disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none transition cursor-pointer"
                                        title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : "1 oylik mahsulot berish rejasini bazadan butunlay o'chirish"}
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    </div>
                                  </div>

                                  {isProductIndicatorOpen && (
                                    <div className="space-y-2.5 pt-1 animate-in fade-in duration-150">
                                      <div className="w-full h-3 rounded-full bg-indigo-100 overflow-hidden border border-indigo-200/70">
                                        <div
                                          className={`h-full rounded-full transition-all duration-500 ${
                                            pct >= 100
                                              ? 'bg-emerald-600'
                                              : pct >= 60
                                                ? 'bg-indigo-600'
                                                : 'bg-violet-600'
                                          }`}
                                          style={{ width: `${pct}%` }}
                                        />
                                      </div>

                                      <div className="grid grid-cols-3 gap-2 text-[11px] font-mono">
                                        <div className="bg-white/90 rounded-xl px-2.5 py-1.5 border border-indigo-100">
                                          <span className="text-[10px] font-sans text-neutral-500 block">Berildi</span>
                                          <strong className="text-emerald-700 font-extrabold block">
                                            {formatNumber(stat.deliveredQuantity ?? 0)} dona
                                          </strong>
                                          <span className="text-[10px] text-neutral-500">
                                            {formatMoney(stat.deliveredAmount)}
                                          </span>
                                        </div>
                                        <div className="bg-white/90 rounded-xl px-2.5 py-1.5 border border-indigo-100">
                                          <span className="text-[10px] font-sans text-neutral-500 block">Reja maqsad</span>
                                          <strong className="text-neutral-900 font-extrabold block">
                                            {formatNumber(stat.targetQuantity ?? 0)} dona
                                          </strong>
                                          <span className="text-[10px] text-neutral-500">
                                            {formatMoney(stat.targetAmount)}
                                          </span>
                                        </div>
                                        <div className="bg-white/90 rounded-xl px-2.5 py-1.5 border border-indigo-100">
                                          <span className="text-[10px] font-sans text-neutral-500 block">Qoldi</span>
                                          <strong className="text-indigo-700 font-extrabold block">
                                            {formatNumber(stat.remainingQuantity ?? 0)} dona
                                          </strong>
                                          <span className="text-[10px] text-neutral-500">
                                            {formatMoney(stat.remainingAmount)}
                                          </span>
                                        </div>
                                      </div>

                                      {/* Rejadagi mahsulotlarga moslik */}
                                      <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200/80 space-y-1.5">
                                        <div className="flex items-center justify-between gap-2 text-[11px]">
                                          <span className="font-extrabold text-emerald-950">
                                            Rejadagi mahsulotlarga moslik:
                                          </span>
                                          <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white font-mono font-extrabold text-[10px]">
                                            {matchStats?.matchPercentage ?? 0}% ({formatNumber(matchStats?.totalMatchedQty ?? 0)} / {formatNumber(matchStats?.totalPlannedQty ?? 0)} dona)
                                          </span>
                                        </div>
                                        {plannedList.length > 0 ? (
                                          <div className="space-y-1 max-h-28 overflow-y-auto pr-0.5">
                                            {plannedList.map((pm) => (
                                              <div
                                                key={pm.key}
                                                className="flex items-center justify-between gap-2 text-[10.5px] bg-white/90 px-2 py-1 rounded-lg border border-emerald-100"
                                              >
                                                <span className="font-semibold text-neutral-800 truncate" title={pm.productName}>
                                                  {pm.productName}
                                                </span>
                                                <span className="font-mono font-bold text-emerald-800 shrink-0">
                                                  {formatNumber(pm.deliveredQty)}/{formatNumber(pm.plannedQty)} {pm.unit} ({pm.matchPercentage}%)
                                                </span>
                                              </div>
                                            ))}
                                          </div>
                                        ) : (
                                          <div className="text-[10.5px] text-neutral-500 italic">
                                            Rejada aniq mahsulot belgilanmagan
                                          </div>
                                        )}
                                      </div>

                                      {/* Rejadan tashqari yana nimalar berilgani */}
                                      <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200/80 space-y-1.5">
                                        <div className="flex items-center justify-between gap-2 text-[11px]">
                                          <span className="font-extrabold text-amber-950">
                                            Yana berilgan (rejadan tashqari):
                                          </span>
                                          <span className="px-2 py-0.5 rounded-full bg-amber-600 text-white font-mono font-extrabold text-[10px]">
                                            {unplannedList.length} tur • {formatNumber(prodProgress.totalUnplannedQty ?? 0)} dona
                                          </span>
                                        </div>
                                        {unplannedList.length > 0 ? (
                                          <div className="space-y-1 max-h-28 overflow-y-auto pr-0.5">
                                            {unplannedList.map((u) => (
                                              <div
                                                key={u.key}
                                                className="flex items-center justify-between gap-2 text-[10.5px] bg-white/90 px-2 py-1 rounded-lg border border-amber-100"
                                              >
                                                <span className="font-semibold text-neutral-800 truncate" title={u.productName}>
                                                  {u.productName}
                                                </span>
                                                <span className="font-mono font-bold text-amber-900 shrink-0">
                                                  {formatNumber(u.quantity)} {u.unit} ({formatMoney(u.totalPrice)})
                                                </span>
                                              </div>
                                            ))}
                                          </div>
                                        ) : (
                                          <div className="text-[10.5px] text-neutral-500 italic">
                                            Rejadan tashqari boshqa mahsulot berilmagan
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </div>

                          {activeMonthlyPlan && (
                            <MonthlyPlanProgressCard
                              plan={activeMonthlyPlan}
                              clients={clients}
                              dailyPlans={dailyPlans}
                              precomputedProgress={adminMonthlyIndicator.debt}
                              userRole={user.role}
                              currentUsername={user.username}
                              onOpenCreatePlan={() => {
                                if (guardOfflineMutation('1 oylik qarz rejasini tahrirlash')) return;
                                setIsCreateNewMonthlyDebtMode(false);
                                setIsCreateMonthlyPlanOpen(true);
                              }}
                              onDeletePlan={() => {
                                if (guardOfflineMutation("1 oylik qarz rejasini o'chirish")) return;
                                setMonthlyPlanToDelete(activeMonthlyPlan);
                              }}
                            />
                          )}

                          {activeMonthlyProductPlan && (
                            <MonthlyProductPlanProgressCard
                              plan={activeMonthlyProductPlan}
                              clients={clients}
                              dailyPlans={dailyPlans}
                              precomputedProgress={adminMonthlyIndicator.product}
                              userRole={user.role}
                              currentUsername={user.username}
                              onOpenCreatePlan={() => {
                                if (guardOfflineMutation('1 oylik mahsulot rejasini tahrirlash')) return;
                                setIsCreateNewMonthlyProductMode(false);
                                setIsCreateMonthlyProductPlanOpen(true);
                              }}
                              onDeletePlan={() => {
                                if (guardOfflineMutation("1 oylik mahsulot rejasini o'chirish")) return;
                                setMonthlyPlanToDelete(activeMonthlyProductPlan);
                              }}
                            />
                          )}
                        </div>
                      )}
                    </section>
                  )}
                </div>
              )}

              {/* Tab 2: Mijozlar ro'yxati va mahsulotlar berilishi */}
              {effectiveAdminTab === 'mijozlar' && (
                <section className="bg-white rounded-3xl border border-rose-100 shadow-xs p-4 sm:p-6 space-y-5 animate-in fade-in duration-150">
                  <div className="flex items-center justify-between gap-3 pb-3 border-b border-rose-100/70">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-rose-700 text-white font-bold flex items-center justify-center shadow-xs shrink-0">
                        <Users className="w-5 h-5" />
                      </div>
                      <div>
                        <h2 className="text-base sm:text-lg font-bold font-display text-neutral-900 tracking-tight">
                          Mijozlar ro&apos;yxati va mahsulotlar berilishi
                        </h2>
                        <p className="text-xs text-neutral-500">
                          Barcha mijozlar qarzdorligi, haqdorligi va mahsulot berilish hisobi
                        </p>
                      </div>
                    </div>
                  </div>

                  <StatsCards
                    stats={stats}
                    userRole={user.role}
                    onOpenBulkEditClients={
                      isAdmin
                        ? () => {
                            if (guardOfflineMutation('Mijozlarni guruhlab tahrirlash')) return;
                            setIsBulkEditClientsOpen(true);
                          }
                        : undefined
                    }
                  />

                  <ClientTable
                    clients={clients}
                    dailyPlans={dailyPlans}
                    onOpenAddModal={() => {
                      if (guardOfflineMutation("Yangi mijoz qo'shish")) return;
                      setEditingClient(null);
                      setIsFormModalOpen(true);
                    }}
                    onViewClient={(client) => {
                      setSelectedClient(client);
                      setIsDetailModalOpen(true);
                    }}
                    onEditClient={(client) => {
                      if (guardOfflineMutation('Mijozni tahrirlash')) return;
                      setEditingClient(client);
                      setIsFormModalOpen(true);
                    }}
                    onDeleteClient={handleDeleteClient}
                    onQuickPayment={(client) => {
                      if (guardOfflineMutation("To'lov / qarz kiritish")) return;
                      setPaymentClient(client);
                      setIsPaymentModalOpen(true);
                    }}
                    onOpenWarehouseDebtModal={(client) => {
                      if (guardOfflineMutation("Ombor qarzdorligi qo'shish")) return;
                      setWarehouseDebtClient(client || null);
                      setIsAddWarehouseDebtOpen(true);
                    }}
                    userRole={user.role}
                    currentUsername={user.username}
                  />
                </section>
              )}

              {/* Tab 3: Tahliliy jadvallar */}
              {effectiveAdminTab === 'tahlil' && (
                <section className="bg-white rounded-3xl border border-rose-100 shadow-xs p-4 sm:p-6 space-y-4 animate-in fade-in duration-150">
                  <div className="flex items-center gap-3 pb-3 border-b border-rose-100/70">
                    <div className="w-10 h-10 rounded-2xl bg-rose-700 text-white font-bold flex items-center justify-center shadow-xs shrink-0">
                      <BarChart3 className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base sm:text-lg font-bold font-display text-neutral-900 tracking-tight">
                        Tahliliy jadvallar
                      </h2>
                      <p className="text-xs text-neutral-500">
                        Ombor, tushumlar va mahsulotlar bo&apos;yicha tahliliy jadvallar
                      </p>
                    </div>
                  </div>

                  <AdminDashboardAnalytics
                    warehouseProducts={warehouseProducts}
                    clients={clients}
                    dailyPlans={dailyPlans}
                    systemLogs={systemLogs}
                    onDeleteWarehouseProduct={handleDeleteWarehouseProduct}
                    userRole={user.role}
                  />
                </section>
              )}

              {/* Tab 4: Agentlar rejasi va hisobotlari */}
              {effectiveAdminTab === 'rejalar' && (
                <section className="bg-white rounded-3xl border border-rose-100 shadow-xs p-4 sm:p-6 space-y-4 animate-in fade-in duration-150">
                  <div className="flex items-center justify-between gap-3 flex-wrap pb-3 border-b border-rose-100/70">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-amber-100 text-amber-900 font-bold flex items-center justify-center shrink-0">
                        <CalendarCheck className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h2 className="text-base sm:text-lg font-bold font-display text-neutral-900 tracking-tight">
                            Agentlar rejasi va hisobotlari
                          </h2>
                        </div>
                      </div>
                    </div>
                  </div>

                  <AdminAgentPlansTable
                    plans={dailyPlans}
                    clients={clients}
                    onRemovePlanItems={handleRemoveDailyPlanItems}
                    navigationTarget={planNavigationTarget}
                    onOpenExecuteModal={(item, editSold, editFinancial) => {
                      if (guardOfflineMutation('Rejani bajarish / tahrirlash')) return;
                      const latestPlans = storageService.getActive24hPlans();
                      const exact = latestPlans.find((p) => p.id === item.id);
                      const itemDateKey = getPlanDateKey(item);
                      const sameDateForClient = latestPlans.find(
                        (p) =>
                          p.clientId === item.clientId &&
                          getPlanDateKey(p) === itemDateKey
                      );
                      const resolved = exact || sameDateForClient || item;
                      setExecutingPlanEditSoldMode(Boolean(editSold));
                      setExecutingPlanEditFinancialMode(Boolean(editFinancial));
                      setExecutingPlanItem(resolved);
                    }}
                  />
                </section>
              )}

              {/* Tab 5: Agentlar eslatmalari va kalendar */}
              {effectiveAdminTab === 'eslatmalar' && (
                <section className="bg-white rounded-3xl border border-amber-200 shadow-xs p-4 sm:p-6 space-y-4 animate-in fade-in duration-150">
                  <div className="flex items-center gap-3 pb-3 border-b border-amber-100">
                    <div className="w-10 h-10 rounded-2xl bg-amber-500 text-white font-bold flex items-center justify-center shrink-0 shadow-xs">
                      <BellRing className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-base sm:text-lg font-bold font-display text-neutral-900 tracking-tight">
                          Agentlar eslatmalari va kalendar
                        </h2>
                        <span className="text-[11px] font-bold text-amber-900 bg-amber-100 px-2 py-0.5 rounded-md border border-amber-300">
                          Jami: {allReminders.length} ta ({pendingRemindersCount} ta kutilmoqda)
                        </span>
                      </div>
                    </div>
                  </div>

                  <AgentRemindersSection
                    reminders={allReminders}
                    clients={clients}
                    allPlans={dailyPlans}
                    currentAgent={user.username}
                    onToggleReminderStatus={handleToggleReminderStatus}
                    onDeleteReminder={handleDeleteReminder}
                    onViewClientHistory={(client) => {
                      setSelectedClient(client);
                      setIsDetailModalOpen(true);
                    }}
                  />
                </section>
              )}

              {/* Tab 6: Taqqoslash */}
              {effectiveAdminTab === 'taqqoslash' && (
                <section className="bg-white rounded-3xl border border-neutral-200 shadow-xs p-4 sm:p-6 space-y-4 animate-in fade-in duration-150">
                  <div className="flex items-center gap-3 pb-3 border-b border-neutral-200">
                    <div className="w-10 h-10 rounded-2xl bg-neutral-900 text-white font-bold flex items-center justify-center shadow-xs shrink-0">
                      <FileSpreadsheet className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base sm:text-lg font-bold font-display text-neutral-900 tracking-tight">
                        Taqqoslash
                      </h2>
                      <p className="text-xs text-neutral-500">
                        Excel (.xlsx) va baza ma&apos;lumotlarini taqqoslash
                      </p>
                    </div>
                  </div>

                  <AdminExcelComparisonSection
                    clients={clients}
                    warehouseProducts={warehouseProducts}
                    dailyPlans={dailyPlans}
                  />
                </section>
              )}

              {/* Tab 7: Tizim amallari va audit loglari (faqat adminc1) */}
              {user.username === 'adminc1' && effectiveAdminTab === 'loglar' && (
                <section className="bg-white rounded-3xl border border-rose-100 shadow-xs p-4 sm:p-6 space-y-4 animate-in fade-in duration-150">
                  <div className="flex items-center gap-3 pb-3 border-b border-rose-100/70">
                    <div className="w-10 h-10 rounded-2xl bg-slate-900 text-white font-bold flex items-center justify-center shadow-xs shrink-0">
                      <ShieldAlert className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-base sm:text-lg font-bold font-display text-neutral-900 tracking-tight">
                          Tizim amallari va audit loglari
                        </h2>
                        <span className="text-[11px] font-bold text-rose-800 bg-rose-50 px-2 py-0.5 rounded-md border border-rose-200">
                          Faqat adminc1 nazorati
                        </span>
                        <span className="text-[11px] font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200">
                          {systemLogs.length} ta amal
                        </span>
                      </div>
                      <p className="text-xs text-neutral-500 mt-0.5">
                        Barcha foydalanuvchilar (agentlar, adminlar) faoliyati va IP manzillari yozuvi
                      </p>
                    </div>
                  </div>

                  <AdminSystemLogsTable
                    logs={systemLogs}
                    currentUsername={user.username}
                    onPurgeLogs={handlePurgeLogs}
                  />
                </section>
              )}

              {/* Tab 8: Foydalanuvchilar va profillar boshqaruvi (faqat adminc1) */}
              {user.username === 'adminc1' && effectiveAdminTab === 'profillar' && (
                <section className="bg-white rounded-3xl border border-rose-100 shadow-xs p-4 sm:p-6 space-y-4 animate-in fade-in duration-150">
                  <div className="flex items-center gap-3 pb-3 border-b border-rose-100/70">
                    <div className="w-10 h-10 rounded-2xl bg-slate-900 text-white font-bold flex items-center justify-center shadow-xs shrink-0">
                      <UserCog className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-base sm:text-lg font-bold font-display text-neutral-900 tracking-tight">
                          Foydalanuvchilar va profillar boshqaruvi
                        </h2>
                        <span className="text-xs text-neutral-500 font-medium">
                          Faqat adminc1 · {activeProfilesCount} ta profil
                        </span>
                      </div>
                      <p className="text-xs text-neutral-500 mt-0.5">
                        Yangi admin yoki agent profili yaratish, muzlatish va 12 soatlik kutish bilan o&apos;chirish
                      </p>
                    </div>
                  </div>

                  <AdminProfilesSection
                    profiles={managedProfiles}
                    currentUsername={user.username}
                    onSaveProfiles={handleSaveManagedProfiles}
                    onFinalizeExpiredNow={handleFinalizeExpiredProfilesNow}
                  />
                </section>
              )}
            </div>
          );
        })()}
      </main>

      {/* Floating Offline Notification */}
      <OfflineIndicator pendingCount={pendingSyncCount} />

      {/* Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-20 right-4 z-50 flex items-center gap-2 px-4 py-3 rounded-2xl bg-neutral-900 text-white text-xs font-semibold shadow-xl border border-rose-500/20 animate-in fade-in slide-in-from-top-4 duration-200"
        >
          <CheckCircle2 className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Add / Edit Client Modal */}
      {isOnline && isFormModalOpen && (
        <ClientFormModal
          isOpen={isOnline && isFormModalOpen}
          onClose={() => {
            setIsFormModalOpen(false);
            setEditingClient(null);
            setClientFormInitialMode('single');
          }}
          onSave={handleSaveClient}
          onBulkImport={handleBulkImportClients}
          editingClient={editingClient}
          currentUserUsername={user.username}
          userRole={user.role}
          initialMode={clientFormInitialMode}
        />
      )}

      {/* Client Detail View & Printable Invoice Modal (With Logs) */}
      {isDetailModalOpen && selectedClient && (
        <ClientDetailModal
        client={selectedClient}
        dailyPlans={dailyPlans}
        isOpen={isDetailModalOpen}
        onClose={() => {
          setIsDetailModalOpen(false);
          setSelectedClient(null);
        }}
        onEdit={(client) => {
          if (user.role !== 'admin') {
            showToast("Agentlar mijoz ma'lumotlarini tahrirlash huquqiga ega emas!");
            return;
          }
          if (guardOfflineMutation('Mijozni tahrirlash')) return;
          setIsDetailModalOpen(false);
          setEditingClient(client);
          setIsFormModalOpen(true);
        }}
        onDelete={(clientId) => {
          if (guardOfflineMutation("Mijozni o'chirish")) return;
          handleDeleteClient(clientId);
          setIsDetailModalOpen(false);
          setSelectedClient(null);
        }}
        onQuickPayment={(client) => {
          if (guardOfflineMutation("To'lov / qarz kiritish")) return;
          setPaymentClient(client);
          setIsPaymentModalOpen(true);
        }}
        onOpenWarehouseDebtModal={(client) => {
          if (guardOfflineMutation("Ombor qarzdorligi qo'shish")) return;
          setWarehouseDebtClient(client);
          setIsAddWarehouseDebtOpen(true);
        }}
        onReopenPlanItems={user.role === 'agent' ? handleReopenPlanItems : undefined}
        onNavigateToPlanDate={(target) => {
          const allPlans = storageService.getDailyPlans();
          let resolvedPlan =
            (target.planId ? allPlans.find((p) => p.id === target.planId) : undefined) ||
            allPlans.find((p) => {
              if (p.clientId !== target.clientId) return false;
              const effDate =
                (p.isClosed && p.closedAt ? p.closedAt.slice(0, 10) : null) ||
                (p as any).lastClosedDateKey ||
                getPlanDateKey(p);
              return effDate === target.planDate || getPlanDateKey(p) === target.planDate;
            });

          const resolvedIsClosed =
            Boolean(resolvedPlan) &&
            !(resolvedPlan!.reopenedAt && !resolvedPlan!.closedAt) &&
            Boolean(resolvedPlan!.isClosed || resolvedPlan!.status === 'yopildi');
          if (resolvedIsClosed) {
            showToast(
              "Bu reja yopilgan! Rejaga o'tish va o'zgartirish uchun avval agent rejani qayta ochishi kerak."
            );
            return;
          }

          setIsDetailModalOpen(false);
          setSelectedClient(null);

          // Agar ushbu sanada reja hali yo'q bo'lsa (masalan dastlabki kiritilgan mahsulot bo'lsa), shu sanaga reja yaratib beramiz
          if (!resolvedPlan && !isOfflineNow()) {
            const clientObj = storageService.getClientById(target.clientId);
            if (clientObj) {
              const createdItems = storageService.createDailyPlan(
                user.username,
                [
                  {
                    clientId: clientObj.id,
                    plannedAction: 'joyiga borildi',
                    planNote: `${target.planDate} sanadagi topshirilgan mahsulot bo'yicha reja`,
                  },
                ],
                target.planDate
              );
              if (createdItems.length > 0) {
                resolvedPlan = createdItems[0];
                if (clientObj.products && clientObj.products.length > 0) {
                  const totalSum = clientObj.products.reduce(
                    (s, p) => s + (p.totalPrice || p.quantity * p.unitPrice),
                    0
                  );
                  const allNow = storageService.getDailyPlans();
                  const idx = allNow.findIndex((p) => p.id === resolvedPlan!.id);
                  if (idx !== -1) {
                    const isoDate = `${target.planDate}T12:00:00.000Z`;
                    allNow[idx] = {
                      ...allNow[idx],
                      createdAt: isoDate,
                      completedAt: isoDate,
                      status: 'bajarildi',
                      actionDone: 'joyiga borildi',
                      productsDelivered: clientObj.products,
                      deliveryPayment: {
                        paymentType: 'qarzga',
                        paymentLabel: 'Qarzga (Nasiya)',
                        paidAmount: 0,
                        debtAmount: totalSum,
                        totalAmount: totalSum,
                      },
                      actionsHistory: [
                        {
                          timestamp: isoDate,
                          author: clientObj.createdBy || user.username,
                          actionDone: 'joyiga borildi',
                          productsDelivered: clientObj.products,
                          deliveryPayment: {
                            paymentType: 'qarzga',
                            paymentLabel: 'Qarzga (Nasiya)',
                            paidAmount: 0,
                            debtAmount: totalSum,
                            totalAmount: totalSum,
                          },
                        },
                      ],
                    };
                    localStorage.setItem('unver_daily_plans_v1', JSON.stringify(allNow));
                    resolvedPlan = allNow[idx];
                    syncPlanToFirestore(resolvedPlan);
                  }
                }
                setDailyPlans([...storageService.getActive24hPlans()]);
              }
            }
          }

          if (isAgent) {
            setAgentActiveTab('reja');
          } else if (isAdmin) {
            setAdminActiveTab('rejalar');
          }

          setPlanNavigationTarget({
            clientId: target.clientId,
            clientName: target.clientName,
            planId: resolvedPlan?.id || target.planId,
            planDate: target.planDate,
            timestamp: Date.now(),
          });

          showToast(`${target.clientName} — ${target.planDate} sanadagi kunlik rejaga o'tildi`);

          if (target.openEditModal && resolvedPlan && !isOfflineNow()) {
            setExecutingPlanEditSoldMode(true);
            setExecutingPlanEditFinancialMode(false);
            setExecutingPlanItem(resolvedPlan);
          }
        }}
        onToggleReminderStatus={handleToggleReminderStatus}
        onDeleteReminder={handleDeleteReminder}
        warehouseProducts={warehouseProducts}
        onSaveClientMonthlyDetails={(clientId, monthlyDetails) => {
          if (guardOfflineMutation("Mijoz oylik ma'lumotlarini saqlash")) return;
          const updated = storageService.updateClient(clientId, { monthlyDetails });
          setClients(storageService.getClients());
          if (updated) {
            setSelectedClient(updated);
            syncClientToFirestore(updated);
            showToast(`"${updated.name}" oylik ma'lumotlari saqlandi.`);
          }
        }}
        userRole={user.role}
        currentUsername={user.username}
      />
      )}

      {/* Quick Payment / Debt Update Modal */}
      {isOnline && isPaymentModalOpen && (
        <QuickPaymentModal
          client={paymentClient}
          isOpen={isOnline && isPaymentModalOpen}
          onClose={() => {
            setIsPaymentModalOpen(false);
            setPaymentClient(null);
          }}
          onSavePayment={handleSavePayment}
        />
      )}

      {/* Admin (adminc / adminc1): Add Warehouse Debt to Client Modal */}
      {isOnline && isAddWarehouseDebtOpen && (
        <AddWarehouseDebtModal
          isOpen={isOnline && isAddWarehouseDebtOpen}
          onClose={() => {
            setIsAddWarehouseDebtOpen(false);
            setWarehouseDebtClient(null);
          }}
          clients={clients}
          initialClient={warehouseDebtClient}
          warehouseProducts={warehouseProducts}
          currentUsername={user.username}
          onSaveWarehouseDebt={handleSaveWarehouseDebt}
        />
      )}

      {/* Admin (or Agent when enabled by Admin): Create 1-Month Debt Recovery Plan Modal */}
      {isOnline && canManageMonthlyPlans && isCreateMonthlyPlanOpen && (
        <CreateMonthlyPlanModal
          isOpen={isOnline && isCreateMonthlyPlanOpen}
          onClose={() => {
            setIsCreateMonthlyPlanOpen(false);
            setIsCreateNewMonthlyDebtMode(false);
          }}
          warehouseProducts={warehouseProducts}
          currentUsername={user.username}
          existingPlan={isCreateNewMonthlyDebtMode ? null : activeMonthlyPlan}
          onSavePlan={handleSaveMonthlyPlan}
        />
      )}

      {/* Admin (or Agent when enabled by Admin): Create 1-Month Product Delivery Plan Modal */}
      {isOnline && canManageMonthlyPlans && isCreateMonthlyProductPlanOpen && (
        <CreateMonthlyProductPlanModal
          isOpen={isOnline && isCreateMonthlyProductPlanOpen}
          onClose={() => {
            setIsCreateMonthlyProductPlanOpen(false);
            setIsCreateNewMonthlyProductMode(false);
          }}
          warehouseProducts={warehouseProducts}
          currentUsername={user.username}
          existingPlan={isCreateNewMonthlyProductMode ? null : activeMonthlyProductPlan}
          onSavePlan={handleSaveMonthlyProductPlan}
        />
      )}

      {/* Agent: Create Daily Plan Modal */}
      {isOnline && isCreatePlanOpen && (
        <CreateDailyPlanModal
          isOpen={isOnline && isCreatePlanOpen}
          onClose={() => setIsCreatePlanOpen(false)}
          clients={clients}
          existingPlans={dailyPlans}
          onConfirmPlan={handleConfirmPlan}
        />
      )}

      {/* Agent: Execute Daily Plan Report Modal */}
      {isOnline && Boolean(executingPlanItem) && (
        <ExecutePlanModal
          planItem={executingPlanItem}
          isOpen={isOnline && !!executingPlanItem}
          initialEditSoldProducts={executingPlanEditSoldMode}
          initialEditFinancialAction={executingPlanEditFinancialMode}
          onClose={() => {
            setExecutingPlanItem(null);
            setExecutingPlanEditSoldMode(false);
            setExecutingPlanEditFinancialMode(false);
          }}
          onSaveReport={handleSavePlanReport}
          onUpdateSoldProducts={handleUpdateSoldProducts}
          onUpdateFinancialAction={handleUpdateFinancialAction}
          onCloseWithoutAction={(planId, reason, closeDate, actionDoneOverride) =>
            handleClosePlanItem(planId, reason, true, closeDate, actionDoneOverride)
          }
          onUpdatePlannedDetails={handleUpdatePlannedDetails}
          onSaveReminder={handleSaveReminder}
          onQuickReopen={
            user?.role === 'agent'
              ? async (planId) => {
                  await handleReopenPlanItems([planId], "Hisob-kitobga tuzatish kiritish uchun");
                  const fresh = storageService.getActive24hPlans().find((p) => p.id === planId);
                  if (fresh) {
                    setExecutingPlanItem({ ...fresh, isClosed: false, status: 'rejalashtirilgan' });
                  }
                }
              : undefined
          }
          client={executingPlanItem ? clients.find((c) => c.id === executingPlanItem.clientId) : null}
          warehouseProducts={warehouseProducts}
          userRole={user?.role === 'admin' ? 'admin' : 'agent'}
        />
      )}

      {/* Firebase Cloud Sync Configuration Modal */}
      {isFirebaseModalOpen && (
        <FirebaseSyncModal
          isOpen={isFirebaseModalOpen}
          onClose={() => setIsFirebaseModalOpen(false)}
          onSyncCompleted={() => {
            storageService.invalidateAllCaches();
            setClients([...storageService.getClients()]);
            setWarehouseProducts([...storageService.getWarehouseProducts()]);
            setDailyPlans([
              ...storageService.getActive24hPlans(user?.role === 'agent' ? user.username : undefined),
            ]);
            setMonthlyPlans([...storageService.getMonthlyPlans()]);
            setSystemLogs([...getLocalSystemLogs()]);
            setPendingSyncCount(storageService.getSyncQueue().length);
          }}
        />
      )}

      {/* Admin: Warehouse Intake / Edit Modal (Omborga mahsulotlar kiritish va tahrirlash) */}
      {isOnline && isWarehouseModalOpen && (
        <WarehouseIntakeModal
          isOpen={isOnline && isWarehouseModalOpen}
          onClose={() => {
            setIsWarehouseModalOpen(false);
            setEditingWarehouseProduct(null);
            if (returnToWarehouseInventory) {
              setReturnToWarehouseInventory(false);
              setIsWarehouseInventoryModalOpen(true);
            }
          }}
          onSave={handleSaveWarehouseProduct}
          onBulkImport={handleBulkImportWarehouseProducts}
          onUpdate={handleUpdateWarehouseProduct}
          editingProduct={editingWarehouseProduct}
          currentUsername={user.username}
        />
      )}

      {/* Admin: Warehouse Inventory Modal (Ombordagi zaxiralar) */}
      {isWarehouseInventoryModalOpen && (
        <WarehouseInventoryModal
          isOpen={isWarehouseInventoryModalOpen}
          onClose={() => setIsWarehouseInventoryModalOpen(false)}
          products={warehouseProducts}
          onEditProduct={(prod) => {
            if (guardOfflineMutation('Ombor mahsulotini tahrirlash')) return;
            setReturnToWarehouseInventory(true);
            setIsWarehouseInventoryModalOpen(false);
            setEditingWarehouseProduct(prod);
            setIsWarehouseModalOpen(true);
          }}
          onDeleteProduct={handleDeleteWarehouseProduct}
          onOpenIntakeModal={() => {
            if (guardOfflineMutation("Omborga mahsulot qo'shish")) return;
            setReturnToWarehouseInventory(true);
            setIsWarehouseInventoryModalOpen(false);
            setEditingWarehouseProduct(null);
            setIsWarehouseModalOpen(true);
          }}
          onOpenInflowsModal={() => setIsWarehouseInflowsModalOpen(true)}
          currentUsername={user.username}
          onProductsBulkUpdated={() => {
            setWarehouseProducts([...storageService.getWarehouseProducts()]);
            showToast("Mahsulotlar muvaffaqiyatli yangilandi!");
          }}
        />
      )}

      {/* Admin: Mijozlarni guruhlab tahrirlash modali */}
      {isAdmin && isBulkEditClientsOpen && (
        <BulkEditClientsModal
          isOpen={isBulkEditClientsOpen}
          onClose={() => setIsBulkEditClientsOpen(false)}
          clients={clients}
          currentUsername={user.username}
          onSaved={(changed) => {
            setClients([...storageService.getClients()]);
            if (changed.length > 0) {
              showToast(`${changed.length} ta mijoz ma'lumotlari yangilandi!`);
            }
          }}
        />
      )}

      {/* Admin: Warehouse Inflows Modal (Omborga kirimlar: dastlabki, keyingi kirimlar, qaytishlar, zakup) */}
      {isAdmin && isWarehouseInflowsModalOpen && (
        <WarehouseInflowsModal
          isOpen={isWarehouseInflowsModalOpen}
          onClose={() => setIsWarehouseInflowsModalOpen(false)}
          products={warehouseProducts}
          dailyPlans={dailyPlans}
          clients={clients}
          zakupIntakes={zakupIntakes}
          onUpdateZakupIntake={handleUpdateZakupIntake}
          onDeleteZakupIntake={handleDeleteZakupIntake}
          onOpenWarehouseInventory={() => setIsWarehouseInventoryModalOpen(true)}
          onOpenIntakeModal={() => {
            if (guardOfflineMutation("Omborga mahsulot qo'shish")) return;
            setEditingWarehouseProduct(null);
            setIsWarehouseModalOpen(true);
          }}
        />
      )}
      {/* Admin: Confirmation Modal for Permanently Deleting a 1-Month Debt or Product Plan */}
      {isAdmin && isOnline && monthlyPlanToDelete && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-rose-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="p-5 sm:p-6 space-y-4">
              <div className="flex items-start gap-3.5">
                <div className="w-11 h-11 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-6 h-6" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-base sm:text-lg font-extrabold text-neutral-900">
                    Rostan ham o&apos;chirib yuborasizmi?
                  </h3>
                  <p className="text-xs sm:text-sm font-bold text-rose-800">
                    {monthlyPlanToDelete.planType === 'product_delivery'
                      ? '1 oylik mahsulot berish rejasi'
                      : '1 oylik qarz undirish rejasi'}{' '}
                    ({monthlyPlanToDelete.startDate} — {monthlyPlanToDelete.endDate})
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-rose-50/80 border border-rose-200/80 text-xs text-neutral-700 space-y-1.5 leading-relaxed">
                <p>
                  <strong className="text-rose-900">Diqqat:</strong> Ushbu reja bazadan{' '}
                  <strong>butunlay o&apos;chirib yuboriladi</strong> va qayta tiklab bo&apos;lmaydi.
                </p>
                <p className="text-neutral-600">
                  Reja shunchaki indikator bo&apos;lgani sababli, mijozlar qarzlari, qabul qilingan
                  tushumlar, berilgan mahsulotlar va ombor qoldiqlariga umuman ta&apos;sir qilmaydi.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={isDeletingMonthlyPlan}
                  onClick={() => setMonthlyPlanToDelete(null)}
                  className="px-4 py-2.5 rounded-xl border border-neutral-200 bg-white hover:bg-neutral-50 text-neutral-700 text-xs sm:text-sm font-bold transition cursor-pointer disabled:opacity-50"
                >
                  Bekor qilish
                </button>
                <button
                  type="button"
                  disabled={isDeletingMonthlyPlan}
                  onClick={handleConfirmDeleteMonthlyPlan}
                  className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 active:bg-rose-800 text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 shadow-sm transition cursor-pointer disabled:opacity-60"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>{isDeletingMonthlyPlan ? "O'chirilmoqda..." : "Ha, butunlay o'chirish"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* User Profile Devices Modal (Telegram-style Qurilmalar) */}
      {user && (
        <UserDevicesModal
          isOpen={isDevicesModalOpen}
          onClose={() => setIsDevicesModalOpen(false)}
          user={user}
          deviceSessions={deviceSessions}
          systemLogs={systemLogs}
          onRefreshDevices={async () => {
            if (guardOfflineMutation("Qurilmalar ro'yxatini yangilash")) return;
            await touchDeviceHeartbeatSession(user, true).catch(() => {});
            await forceCloudSyncNow({
              onDeviceSessionsChange: (remoteSessions) => {
                const merged = mergeDeviceSessionsLists([
                  storageService.getDeviceSessions(),
                  remoteSessions,
                ]);
                storageService.saveDeviceSessions(merged);
                setDeviceSessions([...merged]);
              },
            }).catch(() => {});
            setDeviceSessions([...storageService.getDeviceSessions()]);
          }}
          onTerminateSession={async (sessionId) => {
            if (guardOfflineMutation('Qurilma seansini tugatish')) return;
            const updated = await revokeRemoteDeviceSession(sessionId, user.username);
            setDeviceSessions([...updated]);
            showToast('Qurilma seansi tugatildi.');
          }}
          onTerminateOtherSessions={async (sessionIds) => {
            if (guardOfflineMutation('Boshqa qurilma seanslarini tugatish')) return;
            if (!sessionIds.length) return;
            const idSet = new Set(sessionIds);
            const nowIso = new Date().toISOString();
            const revokedBy = normalizeDeviceSessionUsername(user.username);
            const nextList = storageService.getDeviceSessions().map((s) =>
              idSet.has(s.id)
                ? {
                    ...s,
                    isLoggedIn: false,
                    revokedAt: nowIso,
                    revokedBy,
                    lastActiveAt: nowIso,
                  }
                : s
            );
            const saved = storageService.saveDeviceSessions(nextList);
            setDeviceSessions([...saved]);
            await syncDeviceSessionsToFirestore(saved);
            showToast('Boshqa barcha qurilma seanslari tugatildi.');
          }}
        />
      )}

      <ExportVariantModal />
    </div>
  );
}
