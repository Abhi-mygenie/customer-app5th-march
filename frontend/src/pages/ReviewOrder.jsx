import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate, useLocation, useParams } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { isValidPhoneNumber } from 'react-phone-number-input';
import { useCart } from '../context/CartContext';
import { isAPS } from '../utils/apsUtils'; // BUG-2026-11-26-001-P2
import { useRestaurantId } from '../utils/useRestaurantId';
import { useRestaurantDetails, useTableConfig, useStations } from '../hooks/useMenuData';
import { useQueryClient } from '@tanstack/react-query'; // CR-2026-06-17-003 APP-12
import { isItemAvailable } from '../utils/itemAvailability'; // CR-2026-06-17-003 APP-12
import { useScannedTable } from '../hooks/useScannedTable';
import { useAuth } from '../context/AuthContext';
import { useRestaurantConfig } from '../context/RestaurantConfigContext';
import { useCurrentTime } from '../hooks/useCurrentTime'; // CR-2026-06-17-003 APP-12
import { getAuthToken, isTokenExpired } from '../utils/authToken';
import { placeOrder, updateCustomerOrder, checkTableStatus, getOrderDetails } from '../api/services/orderService';
import { DEFAULT_THEME } from '../constants/theme';
import { ENDPOINTS } from '../api/config/endpoints';
import OrderItemCard from '../components/OrderItemCard/OrderItemCard';
import PreviousOrderItems from '../components/PreviousOrderItems/PreviousOrderItems';
import { IoArrowBackOutline, IoPersonOutline } from "react-icons/io5";
import { isMultipleMenu } from '../api/utils/restaurantIdConfig';
import { MdOutlineShoppingBag } from "react-icons/md";
// import { GiShoppingCart } from "react-icons/gi";
import ReviewOrderPriceBreakdown from '../components/ReviewOrderPriceBreakdown/ReviewOrderPriceBreakdown';
import { RiFileList3Line } from "react-icons/ri";
import CustomerDetails from '../components/CustomerDetails/CustomerDetails';
import PaymentMethodSelector from '../components/PaymentMethodSelector';
import TableRoomSelector from '../components/TableRoomSelector/TableRoomSelector';
import LoyaltyRewardsSection from '../components/LoyaltyRewardsSection/LoyaltyRewardsSection';
import { calculateCartItemPrice } from '../api/transformers/helpers';
import { calculateTaxBreakdown } from '../utils/taxCalculation';
import { isDineInOrRoom, hasAssignedTable } from '../utils/orderTypeHelpers';
import logger from '../utils/logger';
import fetchWithTimeout, { DEFAULT_WRITE_TIMEOUT_MS } from '../utils/fetchWithTimeout'; // CR-2026-02-XX-001
import NotificationPopup from '../components/NotificationPopup/NotificationPopup';
import { shouldBlockNonQrOrder, buildNonQrBlockPayload } from '../utils/orderAccessPolicy';
import { isChannelOpen, getChannelNextOpenTime } from '../utils/itemAvailability'; // CR-2026-08-06-001
import { postNonQrBlock } from '../api/services/diagnosticsService';
import NonQrBlockModal from '../components/NonQrBlockModal';
import './ReviewOrder.css';
import { crmGetLoyaltyRules, crmGetMaxRedeemable, crmValidateCoupon, buildUserId, crmGetCouponList } from '../api/services/crmService'; // CR-2026-10-03-004 Part B · CR-2026-10-09-003 · CR-2026-10-09-002 · CR-2026-10-11-008 · CR-2026-10-11-009
import { crmSkipOtpWithRetry } from '../api/services/crmSkipOtpRetry'; // CR-2026-10-11-008
import CouponDiscoveryList from '../components/CouponDiscoveryList/CouponDiscoveryList'; // CR-2026-10-11-009

// === CA-008 Phase 2: Extracted pure helper functions ===

const buildBillSummary = ({ itemTotal, pointsDiscount, pointsToRedeem, couponDiscount = 0, subtotalAfterDiscount, serviceCharge, finalSubtotal, itemCgst, itemSgst, scCgst, scSgst, finalCgst, finalSgst, finalVat, finalTotalTax, gstRate, vatRate, scGstRate, roundedTotal, hasRoundingDiff, totalToPay }) => ({
  itemTotal,
  pointsDiscount,
  pointsRedeemed: pointsToRedeem,
  couponDiscount, // CR-2026-10-09-002
  serviceCharge,
  subtotal: finalSubtotal,
  subtotalBeforeServiceCharge: subtotalAfterDiscount,
  cgst: itemCgst,
  sgst: itemSgst,
  scCgst,
  scSgst,
  vat: finalVat,
  gstRate,
  vatRate,
  scGstRate,
  totalTax: finalTotalTax,
  // Kept for any legacy consumer expecting combined values
  finalCgst,
  finalSgst,
  grandTotal: roundedTotal,
  originalTotal: hasRoundingDiff ? totalToPay : null
});

const buildOrderItems = (cartItems) => cartItems.map(item => ({
  name: item.item?.name || 'Item',
  quantity: item.quantity,
  price: item.item?.price || item.totalPrice / item.quantity,
  totalPrice: item.totalPrice,
  veg: item.item?.veg === 1 || item.item?.veg === true
}));

// BUG-2026-10-12-002: normalise a stored phone to E.164 without eating the leading "91" of a 10-digit national number
const toE164India = (phone) => {
  if (!phone) return '';
  if (phone.startsWith('+')) return phone;
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  return `+91${digits}`;
};

// CR-2026-10-12-002: CRM /validate items[] shape (food_id|item_id + quantity + unit_price minimum)
const buildCrmItems = (cartItems) => (cartItems || []).map(ci => ({
  food_id: String(ci.itemId),
  item_id: String(ci.itemId),
  name: ci.item?.name || 'Item',
  quantity: ci.quantity,
  unit_price: ci.item?.price || ci.totalPrice / ci.quantity,
}));

// CR-2026-10-11-008: full CRM error code map · CR-2026-10-12-002: +5 engine-path codes, hoisted for B8 re-validate
const COUPON_ERROR_MAP = {
  INVALID_CODE:                  'Invalid coupon code',
  NOT_FOUND:                     'Invalid coupon code',
  EXPIRED:                       'This coupon has expired',
  INACTIVE:                      'This coupon is no longer valid',
  CUSTOMER_USAGE_LIMIT_REACHED:  "You've already used this coupon the maximum number of times",
  PER_USER_LIMIT:                "You've already used this coupon the maximum number of times",
  CUSTOMER_NOT_ELIGIBLE:         'This coupon is not available for your account',
  MIN_ORDER_NOT_MET:             'Minimum order value not met for this coupon',
  CHANNEL_NOT_VALID:             'This coupon is not valid for this order type',
  OUTSIDE_TIME_WINDOW:           'This coupon is only valid during specific hours',
  CUSTOMER_REQUIRED:             'Enter your phone number to use this coupon',
  MISSING_ITEMS_FOR_BXGY_COUPON: 'Add the required items to your cart to use this coupon',
  MISSING_ITEMS_FOR_ITEM_COUPON: 'Add the required items to your cart to use this coupon',
  NO_ELIGIBLE_BUY_ITEMS_IN_CART: "Your cart doesn't have the items this coupon needs",
};

const buildPreviousItems = (previousOrderItems, isEditMode) => {
  if (!isEditMode) return [];
  return previousOrderItems.map(item => ({
    name: item.item?.name || 'Item',
    quantity: item.quantity,
    price: item.unitPrice || item.price || 0,
    totalPrice: (item.unitPrice || item.price || 0) * item.quantity,
    veg: item.item?.veg === true || item.item?.veg === 1
  }));
};

const ReviewOrder = () => {
  const navigate = useNavigate();
  const { restaurantId } = useRestaurantId();
  const { isAuthenticated, user, isCustomer, setRestaurantScope, crmToken, setCrmAuth } = useAuth(); // CR-2026-10-11-008: setCrmAuth for two-step coupon flow
  const { showCustomerDetails: configShowCustomerDetails, showCustomerName: configShowCustomerName, showCustomerPhone: configShowCustomerPhone, showCookingInstructions: configShowCookingInstructions, showSpecialInstructions: configShowSpecialInstructions, showPriceBreakdown: configShowPriceBreakdown, showTableInfo: configShowTableInfo, showLoyaltyPoints: configShowLoyaltyPoints, showCouponCode: configShowCouponCode, fetchConfig, codEnabled, onlinePaymentDinein, onlinePaymentTakeaway, onlinePaymentDelivery, payOnlineLabel, payAtCounterLabel, allowNonQrOrders, categoryTimings, itemTimings,
    deliveryShifts, takeawayShifts, dineInShifts, roomShifts, walkinShifts,
    restaurantShifts, restaurantOpen,
  } = useRestaurantConfig(); // CR-2026-06-17-003 APP-12 | CR-2026-08-06-001
  // console.log('restaurantId', restaurantId);

  // Inside ReviewOrder component, add:
  const location = useLocation();
  const params = useParams();
  const stationId = location.state?.stationId || params.stationId;

  const { 
    cartItems, 
    getTotalItems, 
    getTotalPrice, 
    clearCart,
    // Edit order mode
    isEditMode,
    editingOrderId,
    previousOrderItems,
    clearEditMode,
    getPreviousOrderTotal,
    // Delivery (Phase 3)
    deliveryAddress,
    deliveryCharge,
    setDeliveryCharge, // BUG-2026-02-XX-001 Plan R2
    clearDeliveryAddress,
    removeFromCart, // CR-2026-06-17-003 APP-12
  } = useCart();

  // CR-2026-06-17-003 APP-12: Current time for availability validation
  const currentTimeInSeconds = useCurrentTime();

  // Fetch restaurant details FIRST to get numeric ID
  const { restaurant } = useRestaurantDetails(restaurantId);
  
  // Use numeric ID from restaurant-info response, fallback to restaurantId
  const numericRestaurantId = restaurant?.id?.toString() || restaurantId;

  // BUG-2026-10-14-001: inventory gates only enforced when restaurant explicitly opts in
  const inventoryEnforced = restaurant?.inventory_negative === 'No';
  const { stations } = useStations(numericRestaurantId);
  // CR-2026-06-17-003 APP-12: QueryClient for forced menu refetch before place-order
  const queryClient = useQueryClient();

  // Fetch admin config
  useEffect(() => {
    if (numericRestaurantId) {
      fetchConfig(numericRestaurantId);
      setRestaurantScope(numericRestaurantId);
    }
  }, [numericRestaurantId, fetchConfig, setRestaurantScope]);

  // CR-2026-10-03-004 Part B: loyalty rules from CRM (replaces backend loyalty-settings direct DB read)
  useEffect(() => {
    const fetchLoyaltyRules = async () => {
      if (!numericRestaurantId) return;
      try {
        const data = await crmGetLoyaltyRules(numericRestaurantId);
        setLoyaltySettings(data); // null on 404 → loyalty section hidden (G4)
      } catch (error) {
        logger.error('order', 'Failed to fetch loyalty rules:', error);
      }
    };
    fetchLoyaltyRules();
  }, [numericRestaurantId]);

  // Fetch table/room configuration (uses numeric ID)
  const { rooms, tables, loading: tablesLoading, error: tablesError, errorMessage: tablesErrorMessage } = useTableConfig(numericRestaurantId);

  // Scanned table from QR code
  const {
    tableId: scannedTableId,
    tableNo: scannedTableNo,
    isScanned,
    roomOrTable: scannedRoomOrTable,
    orderType: scannedOrderType,
  } = useScannedTable();

  // console.log('🔍 Debug Scanned Table:', {
  //   restaurantId,
  //   scannedTableId,
  //   scannedTableNo,
  //   scannedRoomOrTable,
  //   scannedOrderType,
  //   isScanned
  // });


  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  // CR Phase-2 — when customer was auto-populated from a checked-in room,
  // the corresponding `guestCustomer.locked` flag in localStorage is `true`.
  // This makes Review Order render the fields read-only with a lock helper.
  const [isCustomerDetailsLocked, setIsCustomerDetailsLocked] = useState(false);
  const [tableNumber, setTableNumber] = useState('');
  const [roomOrTable, setRoomOrTable] = useState(null); // 'room' | 'table' | null
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [couponCode, setCouponCode] = useState('');
  // CR-2026-10-09-002: coupon validation state
  const [couponDiscount, setCouponDiscount] = useState(0);
  const [appliedCouponCode, setAppliedCouponCode] = useState('');
  const [appliedCouponTitle, setAppliedCouponTitle] = useState('');
  const [couponStackable, setCouponStackable] = useState(true);
  const [couponLoading, setCouponLoading] = useState(false);
  const [couponError, setCouponError] = useState('');
  // CR-2026-10-11-009: coupon discovery list state
  const [couponList, setCouponList] = useState([]);
  const [couponListLoading, setCouponListLoading] = useState(false);
  const [recommendedCode, setRecommendedCode] = useState(null);   // CR-2026-10-12-002: CRM recommended_code
  const autoApplyAttempted = useRef(false);                        // CR-2026-10-12-002 D-AUTO: once per mount
  const autoAppliedCode = useRef(null);                            // CR-2026-10-12-002: for "Best offer applied" cue
  const lastValidatedSubtotal = useRef(null);                      // CR-2026-10-12-002 B8
  
  // Payment method selection state (FEAT-001)
  const [paymentMethod, setPaymentMethod] = useState('cod'); // 'online' | 'cod' — default COD, user switches to online if Razorpay configured
  // Session storage key for customer info persistence during edit order
  const SESSION_CUSTOMER_KEY = 'sessionCustomerInfo';

  // ─── SERVICE_CHARGE_MAPPING CR (adjacent fix) — persist manually-selected room/table ───
  // For restaurants where the user PICKS a room/table (e.g. 716) instead of arriving via QR,
  // write the selection to sessionStorage using the same key shape as useScannedTable, so
  // downstream screens (OrderSuccess, menu) can read via the hook without parallel code paths.
  // Effective only for pre-order screens; OrderSuccess prefers API values post-order.
  useEffect(() => {
    if (!numericRestaurantId || !roomOrTable) return;
    if (!tableNumber) return;
    // 716 (Hyatt Centric): when the room came from manual selection (no scanner
    // context), do NOT persist it. Otherwise useScannedTable would re-hydrate it
    // on the next visit and auto-select a stale room. Scanner-provided rooms
    // (scannedTableId truthy) still persist via useScannedTable's own write.
    if (String(numericRestaurantId) === '716' && !scannedTableId) return;
    const pool = roomOrTable === 'room' ? rooms : tables;
    const entry = (pool || []).find((x) => String(x.id) === String(tableNumber));
    if (!entry) return;
    try {
      sessionStorage.setItem(
        `scanned_table_${numericRestaurantId}`,
        JSON.stringify({
          table_id: String(entry.id), // Coerce to string — keeps the "URL-param" contract used by useScannedTable consumers (avoids tableNumber.trim crash downstream).
          table_no: entry.table_no,
          room_or_table: roomOrTable,
          order_type: 'dinein',
          food_for: null,
        })
      );
    } catch (e) {
      // ignore quota / privacy errors
    }
  }, [numericRestaurantId, tableNumber, roomOrTable, rooms, tables, scannedTableId]);

  // Save customer info to sessionStorage whenever it changes
  useEffect(() => {
    if ((customerName || customerPhone) && numericRestaurantId) {
      sessionStorage.setItem(SESSION_CUSTOMER_KEY, JSON.stringify({
        name: customerName,
        phone: customerPhone,
        restaurantId: numericRestaurantId
      }));
    }
  }, [customerName, customerPhone, numericRestaurantId]);

  // Loyalty settings for points calculation
  const [loyaltySettings, setLoyaltySettings] = useState(null);

  // CR-2026-10-09-003: CRM server-side max redemption state
  const [maxRedeemable, setMaxRedeemable] = useState(null);
  const [maxRedeemableLoading, setMaxRedeemableLoading] = useState(false);

  // Points redemption state
  const [isUsingPoints, setIsUsingPoints] = useState(false);
  const [showNonQrBlockModal, setShowNonQrBlockModal] = useState(false);
  const [pointsToRedeem, setPointsToRedeem] = useState(0);
  const [pointsDiscount, setPointsDiscount] = useState(0);

  // Customer lookup state (phone-based identification)
  const [lookedUpCustomer, setLookedUpCustomer] = useState(null); // { found, name, total_points, tier }
  const [isLookingUp, setIsLookingUp] = useState(false);

  const [showPhoneError, setShowPhoneError] = useState(false);

  // Token management state
  const [authToken, setAuthToken] = useState(null);
  const [isLoadingToken, setIsLoadingToken] = useState(false);
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);
  // SECURITY: Synchronous guard to prevent double-fire before React re-render disables the button.
  // useRef is used (not useState) because ref updates are synchronous and don't cause re-renders.
  const isPlacingOrderRef = useRef(false);
  // SECURITY: Tracks whether placeOrder API was dispatched in the current attempt.
  // Used to detect network-loss scenarios where order may have reached server but no response came back.
  const orderDispatchedRef = useRef(false);
  const deliveryChargeTimerRef = useRef(null); // BUG-2026-02-XX-001 Plan R3: debounce for cart-change delivery re-check
  // CR-2026-12-19-001 B1: delivery eligibility gate state + stale-response guard
  const [deliveryCheck, setDeliveryCheck] = useState({ status: 'idle', requiredMin: null, shortfall: 0 });
  const deliveryCheckSeqRef = useRef(0);

  // Countdown state for empty-cart redirect
  const [countdown, setCountdown] = useState(10);

  // Strip country code prefix from phone for PhoneInput (it handles country code via flag dropdown)
  const stripCountryCode = (phone) => {
    if (!phone) return '';
    if (phone.startsWith('+91')) return phone.slice(3);
    if (phone.startsWith('91') && phone.length > 10) return phone.slice(2);
    return phone;
  };

  // Pre-fill from sessionStorage first (for edit order scenarios)
  // Only pre-fill if stored restaurantId matches current restaurant
  useEffect(() => {
    try {
      const savedSession = sessionStorage.getItem(SESSION_CUSTOMER_KEY);
      if (savedSession) {
        const { name, phone, restaurantId: savedRestaurantId } = JSON.parse(savedSession);
        
        // Only pre-fill if restaurant matches (or no restaurantId stored - legacy data)
        if (savedRestaurantId && savedRestaurantId !== numericRestaurantId) {
          // Different restaurant - clear the stale data
          sessionStorage.removeItem(SESSION_CUSTOMER_KEY);
          return;
        }
        
        if (name && !customerName) setCustomerName(name);
        if (phone && !customerPhone) {
          // Store E.164 format (+91...) so PhoneInput shows India flag correctly
          const formattedPhone = toE164India(phone); // BUG-2026-10-12-002
          setCustomerPhone(formattedPhone);
        }
      }
    } catch (e) {
      // Ignore parse errors
    }
  }, [numericRestaurantId]);

  // Pre-fill from guest capture (localStorage) - only if sessionStorage didn't have data
  // Only pre-fill if stored restaurantId matches current restaurant
  useEffect(() => {
    if (!isAuthenticated && !customerName && !customerPhone) {
      try {
        const savedGuest = localStorage.getItem('guestCustomer');
        if (savedGuest) {
          const { name, phone, restaurantId: savedRestaurantId, locked } = JSON.parse(savedGuest);

          // Only pre-fill if restaurant matches (or no restaurantId stored - legacy data)
          if (savedRestaurantId && savedRestaurantId !== numericRestaurantId) {
            // Different restaurant - clear the stale data
            localStorage.removeItem('guestCustomer');
            return;
          }

          if (name && !customerName) setCustomerName(name);
          if (phone && !customerPhone) {
            // Store E.164 format (+91...) so PhoneInput shows India flag correctly
            const formattedPhone = toE164India(phone); // BUG-2026-10-12-002
            setCustomerPhone(formattedPhone);
          }
          // CR Phase-2 — if the guest was auto-populated from a checked-in room,
          // honour the lock flag so the fields render read-only.
          if (locked === true) setIsCustomerDetailsLocked(true);
        }
      } catch (e) {
        // Ignore parse errors
      }
    }
  }, [isAuthenticated, customerName, customerPhone, numericRestaurantId]);

  // Pre-fill from logged in user
  useEffect(() => {
    if (isAuthenticated && isCustomer && user) {
      if (user.name && !customerName) setCustomerName(user.name);
      if (user.phone && !customerPhone) {
        // Store E.164 format (+91...) so PhoneInput shows India flag correctly
        const phone = user.phone;
        const formattedPhone = toE164India(phone); // BUG-2026-10-12-002
        setCustomerPhone(formattedPhone);
      }
      // Set looked up customer from auth user data
      setLookedUpCustomer({
        found: true,
        name: user.name || '',
        total_points: user.total_points || 0,
        tier: user.tier || 'Bronze',
      });
    }
  }, [isAuthenticated, isCustomer, user]);

  // Reset ALL form states when restaurant changes (scan & order app - user is at one restaurant at a time)
  // Uses localStorage to track previous restaurant ID (survives component re-mounts)
  const PREV_RESTAURANT_KEY = 'prevRestaurantId';
  
  useEffect(() => {
    const prevRestaurantId = localStorage.getItem(PREV_RESTAURANT_KEY);
    
    // Only reset if restaurant actually changed (not on initial mount)
    if (prevRestaurantId && prevRestaurantId !== numericRestaurantId && numericRestaurantId) {
      // Clear customer details
      setCustomerName('');
      setCustomerPhone('');
      setIsCustomerDetailsLocked(false);
      setLookedUpCustomer(null);
      
      // Clear table/room selection
      setTableNumber('');
      setRoomOrTable(null);
      
      // Clear order details
      setSpecialInstructions('');
      setCouponCode('');
      // CR-2026-10-09-002: clear coupon state on restaurant change
      setCouponDiscount(0);
      setAppliedCouponCode('');
      setAppliedCouponTitle('');
      setCouponStackable(true);
      setCouponError('');
      setCouponList([]);          // CR-2026-10-11-009
      setCouponListLoading(false); // CR-2026-10-11-009
      setRecommendedCode(null);                  // CR-2026-10-12-002
      autoApplyAttempted.current = false;        // CR-2026-10-12-002
      autoAppliedCode.current = null;            // CR-2026-10-12-002
      lastValidatedSubtotal.current = null;      // CR-2026-10-12-002
      
      // Clear loyalty/points state
      setLoyaltySettings(null);
      setIsUsingPoints(false);
      setPointsToRedeem(0);
      setPointsDiscount(0);
      
      // Clear session/local storage for customer details
      sessionStorage.removeItem('sessionCustomerInfo');
      localStorage.removeItem('guestCustomer');
      
      // Clear auth token on restaurant change
      localStorage.removeItem('auth_token');
      
      logger.order(`Restaurant changed from ${prevRestaurantId} to ${numericRestaurantId} - cleared all form states`);
    }
    
    // Store current restaurant ID for next comparison (CartContext also does this, but this ensures it's set)
    if (numericRestaurantId) {
      localStorage.setItem(PREV_RESTAURANT_KEY, numericRestaurantId);
    }
  }, [numericRestaurantId]);

  // CR-2026-10-03-004 Part C: customer-lookup retired — F2=(a): no token → no points/tier block shown.
  // Name pre-fill comes from sessionStorage/guestCustomer (set at LandingPage). No retry, no toast.

  // Validate phone number (10 digits for India)
  const isPhoneNumberValid = useMemo(() => {
    // if (!customerPhone) return false;
    if (!customerPhone || customerPhone.trim() === '') {
      return true;
    }

    // Check if it's a valid international phone number
    if (!isValidPhoneNumber(customerPhone)) {
      return false;
    }

    // For India (+91), check if it's exactly 10 digits
    if (customerPhone.startsWith('+91')) {
      const digits = customerPhone.replace(/\D/g, '');
      const phoneDigits = digits.slice(2); // Remove country code (91)
      return phoneDigits.length === 10;
    }

    // For other countries, just check if it's valid
    return true;
  }, [customerPhone]);

  // Check if customer details are filled
  const isCustomerDetailsFilled = useMemo(() => {
    return customerName.trim().length > 0 && isPhoneNumberValid;
  }, [customerName, isPhoneNumberValid]);

  // Clear phone error when phone becomes valid
  useEffect(() => {
    if (isPhoneNumberValid && showPhoneError) {
      setShowPhoneError(false);
    }
  }, [isPhoneNumberValid, showPhoneError]);

  // Control visibility of coupon and loyalty sections
  // Show only if: (1) API value is true AND (2) Customer details are filled
  const showCoupon = useMemo(() => {
    if (!restaurant) return false;

    // Check API value (support multiple possible field names)
    const couponEnabled =
      restaurant.is_coupon === 'Yes';


    // Both conditions must be true + admin config toggle
    return couponEnabled && isCustomerDetailsFilled && configShowCouponCode;
  }, [restaurant, isCustomerDetailsFilled, configShowCouponCode]);

  const showLoyalty = useMemo(() => {
    if (!restaurant) return false;

    // Check API value (support multiple possible field names)
    const loyaltyEnabled =
      restaurant.is_loyalty === 'Yes';


    // Both conditions must be true + admin config toggle
    return loyaltyEnabled && isCustomerDetailsFilled && configShowLoyaltyPoints;
  }, [restaurant, isCustomerDetailsFilled, configShowLoyaltyPoints]);

  // Check if restaurant has multiple menus (table number required)
  const isMultiMenu = isMultipleMenu(restaurant);

  // Order page configurability flags - from admin config
  const showCustomerDetails = configShowCustomerDetails;
  const showCustomerName = configShowCustomerName;
  const showCustomerPhone = configShowCustomerPhone;
  const showCookingInstructions = configShowCookingInstructions;
  const showSpecialInstructions = configShowSpecialInstructions;
  const showPriceBreakdown = configShowPriceBreakdown;
  const showTableInfo = configShowTableInfo;

  // Payment options logic (FEAT-001)
  const hasRazorpayKey = !!restaurant?.razorpay?.razorpay_key;
  
  // Determine online payment availability based on order type
  const onlinePaymentEnabled = useMemo(() => {
    if (!hasRazorpayKey) return false;
    const orderType = scannedOrderType || 'dinein';
    if (orderType === 'dinein') return onlinePaymentDinein;
    if (orderType === 'takeaway') return onlinePaymentTakeaway;
    if (orderType === 'delivery') return onlinePaymentDelivery;
    return onlinePaymentDinein; // Default to dinein setting
  }, [hasRazorpayKey, scannedOrderType, onlinePaymentDinein, onlinePaymentTakeaway, onlinePaymentDelivery]);
  
  // Set default payment method based on available options
  useEffect(() => {
    if (onlinePaymentEnabled && !codEnabled) {
      setPaymentMethod('online');
    } else if (!onlinePaymentEnabled && codEnabled) {
      setPaymentMethod('cod');
    } else if (onlinePaymentEnabled && codEnabled) {
      setPaymentMethod('online'); // Default to online when both available
    }
  }, [onlinePaymentEnabled, codEnabled]);

  // Validate room/table selection and number (required for multi-menu restaurants)
  const isTableNumberValid = () => {
    if (!isMultiMenu) return true; // Not required for other restaurants
    if (!roomOrTable) return false; // Must select Room or Table
    return String(tableNumber || '').trim().length > 0; // Defensive: tableNumber may arrive as a number from session-storage write-back
  };

  // Handle room/table selection change
  const handleRoomOrTableChange = (value) => {
    setRoomOrTable(value);
    setTableNumber('');
  };

  // Handle change table button click
  // const handleChangeTable = () => {
  //   clearScannedTable();
  //   setTableNumber('');
  //   setRoomOrTable(null);
  // };

  // FEAT-002-PREP: Auto-fill table only for dine-in/room orders
  useEffect(() => {
    const is716 = String(restaurantId) === '716';
    const needsTableAutoFill = isDineInOrRoom(scannedOrderType) && scannedTableId;
    if (isScanned && needsTableAutoFill) {
      setTableNumber(scannedTableId); // Set table_id for API payload
      // Restaurant 716 (Hyatt Centric) is a room-only hotel — always use 'room' regardless of QR type
      setRoomOrTable(is716 ? 'room' : (scannedRoomOrTable || 'table'));
    }
  }, [isScanned, scannedTableId, scannedRoomOrTable, scannedOrderType, restaurantId]);

  // Restaurant 716: force 'room' type and start every new order with an empty selection.
  // Runs on mount (and whenever restaurantId changes) so returning to Review after a success
  // or switching restaurants always requires a fresh room pick.
  useEffect(() => {
    if (String(restaurantId) !== '716') return;
    setRoomOrTable('room');
    // Only clear tableNumber if the URL/scan didn't pre-fill it — the auto-fill effect above
    // will re-populate it on the next tick when a scanned tableId is present.
    if (!scannedTableId) {
      setTableNumber('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurantId]);

  const totalItems = getTotalItems();
  const subtotal = getTotalPrice();

  // CR-2026-10-09-003: CRM server-side redemption cap — D1=(b) re-call on subtotal change debounced 500ms · CR-2026-10-12-003: also on coupon/points change
  // NOTE: must be placed AFTER `subtotal` declaration to avoid TDZ ReferenceError
  useEffect(() => {
    if (!isAuthenticated || !crmToken) {
      setMaxRedeemable(null);
      return;
    }
    if (!subtotal || subtotal <= 0) {
      setMaxRedeemable(null);
      return;
    }
    setMaxRedeemableLoading(true);
    const timer = setTimeout(async () => {
      try {
        const result = await crmGetMaxRedeemable(crmToken, subtotal, {
          couponDiscount,                                        // CR-2026-10-12-003
          pointsToRedeem: isUsingPoints ? pointsToRedeem : 0,    // CR-2026-10-12-003
        });
        if (isUsingPoints && result?.points_to_redeem_applied != null && result.points_to_redeem_applied !== pointsToRedeem) {
          logger.order(`[CR-2026-10-12-003] CRM clamped points_to_redeem ${pointsToRedeem} → ${result.points_to_redeem_applied}`); // diagnostic only
        }
        setMaxRedeemable(result);
      } catch (err) {
        // D3=(a): disable Use on failure — safer than over-redemption
        logger.error('order', 'Failed to fetch max-redeemable:', err);
        setMaxRedeemable(null);
      } finally {
        setMaxRedeemableLoading(false);
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [isAuthenticated, crmToken, subtotal, couponDiscount, isUsingPoints, pointsToRedeem]); // CR-2026-10-12-003: re-fetch on coupon/points change

  // CR-2026-10-11-009: coupon discovery list · CR-2026-10-12-002: engine path — pass order_total, debounce on subtotal,
  // keep recommended_code; 429 keeps previous list. Re-fetches when crmToken changes (anon → authenticated).
  useEffect(() => {
    if (!showCoupon) return;
    if (!subtotal || subtotal <= 0) { setCouponList([]); setRecommendedCode(null); return; }
    let cancelled = false;
    setCouponListLoading(true);
    const channel = scannedOrderType === 'dinein' ? 'dine_in' : (scannedOrderType || 'dine_in');
    const timer = setTimeout(() => {
      crmGetCouponList(crmToken || null, channel, crmToken ? null : numericRestaurantId, subtotal)
        .then(data => {
          if (cancelled) return;
          setCouponList(Array.isArray(data) ? data : (data?.coupons || []));
          setRecommendedCode(Array.isArray(data) ? null : (data?.recommended_code ?? null));
        })
        .catch(err => {
          if (cancelled) return;
          if (err?.status === 429) return; // rate-limited: keep what we have
          setCouponList([]); setRecommendedCode(null);
        })
        .finally(() => { if (!cancelled) setCouponListLoading(false); });
    }, 500);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [showCoupon, crmToken, numericRestaurantId, scannedOrderType, subtotal]); // CR-2026-10-12-002: +subtotal
  
  // Previous order subtotal (for edit mode)
  const previousSubtotal = isEditMode ? getPreviousOrderTotal() : 0;

  // Calculate totals (GST, VAT will be added in future)
  // ─── Tax Calculation (from cart items) ────────────────────────
  // CA-004: Uses centralized calculateTaxBreakdown utility
  const taxBreakdown = useMemo(() => {
    const isGstEnabled = restaurant?.gst_status === true || restaurant?.gst_status === 'Yes';
    
    logger.tax('=== TAX DEBUG START ===');
    logger.tax('GST Status (restaurant level):', isGstEnabled);
    logger.tax('Cart items (new):', cartItems.length);
    logger.tax('Previous order items:', previousOrderItems?.length || 0);

    // Normalize NEW cart items
    const newItems = cartItems.map((cartItem, index) => {
      const fullPrice = calculateCartItemPrice(cartItem);
      const taxPercent = parseFloat(cartItem.item.tax) || 0;
      const taxType = cartItem.item.tax_type || 'GST';

      logger.tax(`New Item ${index + 1}: ${cartItem.item.name?.substring(0, 20)}`);
      logger.tax(`  - Price: ₹${fullPrice}, Qty: ${cartItem.quantity}`);
      logger.tax(`  - Tax: ${taxPercent}% (${taxType})`);

      return { fullPrice, quantity: cartItem.quantity, taxPercent, taxType, isCancelled: false };
    });

    // Normalize PREVIOUS order items (exclude cancelled: foodStatus === 3)
    const prevItems = (previousOrderItems || []).map((prevItem, index) => {
      const fullPrice = prevItem.fullPrice ?? prevItem.price ?? 0;
      const quantity = prevItem.quantity || 1;
      const taxPercent = parseFloat(prevItem.item?.tax) || 0;
      const taxType = prevItem.item?.tax_type || 'GST';
      const isCancelled = prevItem.foodStatus === 3;

      if (!isCancelled) {
        logger.tax(`Previous Item ${index + 1}: ${prevItem.item?.name?.substring(0, 20)}`);
        logger.tax(`  - Full Price: ₹${fullPrice}, Qty: ${quantity}`);
        logger.tax(`  - Tax: ${taxPercent}% (${taxType})`);
      }

      return { fullPrice, quantity, taxPercent, taxType, isCancelled };
    });

    const result = calculateTaxBreakdown([...newItems, ...prevItems], isGstEnabled);

    logger.tax('=== TAX DEBUG SUMMARY ===');
    logger.tax(`Total GST: ₹${result.totalGst} (CGST: ₹${result.cgst}, SGST: ₹${result.sgst})`);
    logger.tax(`Total VAT: ₹${result.vat}`);
    logger.tax('=== TAX DEBUG END ===');

    return result;
  }, [cartItems, previousOrderItems, restaurant?.gst_status]);

  // BUG-2026-11-26-001-P2: display-only tax breakdown (APS items use fullPrice=0)
  const taxBreakdownDisplay = useMemo(() => {
    const isGstEnabled = restaurant?.gst_status === true || restaurant?.gst_status === 'Yes';
    const newItems = cartItems.map(cartItem => ({
      fullPrice: isAPS(cartItem.item) ? 0 : calculateCartItemPrice(cartItem),
      quantity: cartItem.quantity,
      taxPercent: parseFloat(cartItem.item.tax) || 0,
      taxType: cartItem.item.tax_type || 'GST',
      isCancelled: false,
    }));
    const prevItems = (previousOrderItems || []).map(prevItem => ({
      fullPrice: prevItem.fullPrice ?? prevItem.price ?? 0,
      quantity: prevItem.quantity || 1,
      taxPercent: parseFloat(prevItem.item?.tax) || 0,
      taxType: prevItem.item?.tax_type || 'GST',
      isCancelled: prevItem.foodStatus === 3,
    }));
    return calculateTaxBreakdown([...newItems, ...prevItems], isGstEnabled);
  }, [cartItems, previousOrderItems, restaurant?.gst_status]);

  const { cgst, sgst, totalGst, vat, totalTax } = taxBreakdown;

  // ─── Final totals ──────────────────────────────────────────────
  // Item Total = sum of all item prices (before tax, before discounts)
  const itemTotal = previousSubtotal + subtotal;
  
  // Subtotal after discounts (this is the base for tax calculation)
  // CR-2026-10-09-002: coupon and loyalty are both pre-tax; both subtract before tax recalculates
  const subtotalAfterDiscount = Math.max(0, itemTotal - pointsDiscount - couponDiscount);
  
  // Recalculate tax on discounted amount (proportional reduction)
  const discountRatio = itemTotal > 0 ? subtotalAfterDiscount / itemTotal : 1;
  const adjustedCgst = parseFloat((cgst * discountRatio).toFixed(2));
  const adjustedSgst = parseFloat((sgst * discountRatio).toFixed(2));
  const adjustedVat = parseFloat((vat * discountRatio).toFixed(2));
  const adjustedTotalTax = parseFloat((adjustedCgst + adjustedSgst + adjustedVat).toFixed(2));

  // ─── Service Charge Mapping (SERVICE_CHARGE_MAPPING CR) ─────────
  // Read service-charge keys from restaurant_details API
  const scAutoApply        = restaurant?.auto_service_charge === 'Yes';
  const scPct              = parseFloat(restaurant?.service_charge_percentage) || 0;
  const scGstRate          = parseFloat(restaurant?.service_charge_tax) || 0;
  // D-1 (DELIVERY_CHARGE_GATING CR): SC applies only to dine-in / room. Takeaway and delivery exempted.
  // isDineInOrRoom returns true for 'dinein', 'room', and null/undefined (legacy QR codes — backward compat).
  const applyServiceCharge = scAutoApply && scPct > 0 && isDineInOrRoom(scannedOrderType);
  const isGstEnabledForSc  = restaurant?.gst_status === true || restaurant?.gst_status === 'Yes';

  // SC base = subtotalAfterDiscount (R2). GST-on-SC gated by gst_status & scGstRate (R3).
  const serviceCharge      = applyServiceCharge
                              ? subtotalAfterDiscount * scPct / 100
                              : 0;
  const gstOnServiceCharge = (applyServiceCharge && isGstEnabledForSc && scGstRate > 0)
                              ? serviceCharge * scGstRate / 100
                              : 0;
  const scCgst             = parseFloat((gstOnServiceCharge / 2).toFixed(2));
  const scSgst             = parseFloat((gstOnServiceCharge / 2).toFixed(2));

  // ─── Delivery Charge gating (DELIVERY_CHARGE_GATING CR D-2) ─────
  // Delivery charge from CartContext is non-zero only when delivery address is selected,
  // but we additionally gate on orderType === 'delivery' for explicit safety.
  const includeDelivery   = scannedOrderType === 'delivery';
  // CR-2026-02-XX-002: POS restaurant.takeaway_charges funds packaging fee for takeaway orders.
  // Returns 0 for all other order types and restaurants that have no takeaway_charges configured.
  const takeawaySurcharge = (scannedOrderType === 'takeaway')
                          ? (restaurant?.takeaway_charges || 0)
                          : 0;
  const effectiveDeliveryCharge = (includeDelivery
                                ? (parseFloat(deliveryCharge) || 0)
                                : 0) + takeawaySurcharge;

  // ─── Delivery GST (DELIVERY_CHARGE_GATING CR D-3, updated CR-2026-06-17-004) ─────
  // Priority chain: prefer delivery-specific rate from POS (delivery_charge_gst),
  // fall back to general item GST rate (gst_tax_percent), else 0.
  // Gated by gst_status (R3), includeDelivery (D-2), rate > 0, delivery > 0.
  // Folds into total_gst_tax_amount via finalCgst/finalSgst — no new payload field.
  const deliveryGstRate     = parseFloat(restaurant?.delivery_charge_gst) || parseFloat(restaurant?.gst_tax_percent) || 0;
  const applyDeliveryGst    = includeDelivery && isGstEnabledForSc && deliveryGstRate > 0 && effectiveDeliveryCharge > 0;
  const gstOnDeliveryCharge = applyDeliveryGst ? effectiveDeliveryCharge * deliveryGstRate / 100 : 0;
  const deliveryCgst        = parseFloat((gstOnDeliveryCharge / 2).toFixed(2));
  const deliverySgst        = parseFloat((gstOnDeliveryCharge / 2).toFixed(2));

  // Uniform tax rates across items (for compliance display). null if mixed.
  const gstItems = (cartItems || []).filter(i => (i?.item?.tax_type || '').toUpperCase() === 'GST');
  const vatItems = (cartItems || []).filter(i => (i?.item?.tax_type || '').toUpperCase() === 'VAT');
  const uniqueGstRates = [...new Set(gstItems.map(i => parseFloat(i?.item?.tax) || 0))];
  const uniqueVatRates = [...new Set(vatItems.map(i => parseFloat(i?.item?.tax) || 0))];
  const gstRate = uniqueGstRates.length === 1 ? uniqueGstRates[0] : null;
  const vatRate = uniqueVatRates.length === 1 ? uniqueVatRates[0] : null;

  // Split aggregates (R4: SC-GST kept separate for display; VAT untouched)
  const itemCgst      = adjustedCgst;
  const itemSgst      = adjustedSgst;
  // D-3 (DELIVERY_CHARGE_GATING CR): include delivery-CGST/SGST alongside item-CGST/SGST and SC-CGST/SGST.
  const finalCgst     = parseFloat((adjustedCgst + scCgst + deliveryCgst).toFixed(2));
  const finalSgst     = parseFloat((adjustedSgst + scSgst + deliverySgst).toFixed(2));
  const finalVat      = adjustedVat;
  const finalTotalTax = parseFloat((finalCgst + finalSgst + finalVat).toFixed(2));
  // D-2 (DELIVERY_CHARGE_GATING CR): include delivery charge in subtotal so it flows into totalToPay and order_amount.
  const finalSubtotal = parseFloat((subtotalAfterDiscount + serviceCharge + effectiveDeliveryCharge).toFixed(2));

  // Grand Total = finalSubtotal + finalTotalTax (R5: single round at the end)
  const totalToPay = parseFloat((finalSubtotal + finalTotalTax).toFixed(2));

  // Round up to ceiling if restaurant has total_round enabled
  const isRoundingEnabled = restaurant?.total_round === 'Yes';
  const roundedTotal = isRoundingEnabled ? Math.ceil(totalToPay) : totalToPay;
  const hasRoundingDiff = isRoundingEnabled && roundedTotal !== totalToPay;
  // BUG-2026-10-25-001: no payment choice needed when nothing to pay
  // BUG-2026-12-22-001: declared after roundedTotal (was L561 → TDZ crash on render)
  const showPaymentSelector = onlinePaymentEnabled && codEnabled && roundedTotal > 0;
  // ROUND_UP_PAYLOAD_GAP fix — positive round-off amount (roundedTotal - totalToPay),
  // 0 when round-off is disabled. Threaded into place/update order payloads as `round_up`.
  const roundUpAmount = isRoundingEnabled
    ? Math.max(0, parseFloat((roundedTotal - totalToPay).toFixed(2)))
    : 0;

  // ─── BUG-2026-11-26-001-P2: APS display-only derived chain ───────────────
  const apsCartItems       = cartItems.filter(ci => isAPS(ci.item));
  const hasCartAPS         = apsCartItems.length > 0;
  const apsUnitTotal       = apsCartItems.reduce((s, ci) => s + (ci.quantity || 1), 0);

  const itemTotalDisplay          = itemTotal - apsUnitTotal;
  const subtotalAfterDiscountDisp = Math.max(0, itemTotalDisplay - pointsDiscount - couponDiscount);
  const discountRatioDisp         = itemTotalDisplay > 0 ? subtotalAfterDiscountDisp / itemTotalDisplay : 1;
  const serviceChargeDisplay      = applyServiceCharge
                                    ? parseFloat((subtotalAfterDiscountDisp * scPct / 100).toFixed(2))
                                    : 0;
  const gstOnScDisplay            = (applyServiceCharge && isGstEnabledForSc && scGstRate > 0)
                                    ? serviceChargeDisplay * scGstRate / 100 : 0;
  const scCgstDisplay             = parseFloat((gstOnScDisplay / 2).toFixed(2));
  const scSgstDisplay             = parseFloat((gstOnScDisplay / 2).toFixed(2));
  const itemCgstDisplay           = parseFloat((taxBreakdownDisplay.cgst * discountRatioDisp).toFixed(2));
  const itemSgstDisplay           = parseFloat((taxBreakdownDisplay.sgst * discountRatioDisp).toFixed(2));
  const finalVatDisplay           = parseFloat((taxBreakdownDisplay.vat * discountRatioDisp).toFixed(2));
  const finalCgstDisplay          = parseFloat((itemCgstDisplay + scCgstDisplay + deliveryCgst).toFixed(2));
  const finalSgstDisplay          = parseFloat((itemSgstDisplay + scSgstDisplay + deliverySgst).toFixed(2));
  const finalSubtotalDisplay      = parseFloat((subtotalAfterDiscountDisp + serviceChargeDisplay + effectiveDeliveryCharge).toFixed(2));
  const finalTotalTaxDisplay      = parseFloat((finalCgstDisplay + finalSgstDisplay + finalVatDisplay).toFixed(2));
  const totalToPayDisplay         = parseFloat((finalSubtotalDisplay + finalTotalTaxDisplay).toFixed(2));
  const roundedTotalDisplay       = isRoundingEnabled ? Math.ceil(totalToPayDisplay) : totalToPayDisplay;
  // ─────────────────────────────────────────────────────────────────────────

  // console.log('totalTax', totalTax);
  // console.log('totalGst', totalGst);
  // console.log('totalVat', vat);
  // console.log('cgst', cgst);
  // console.log('sgst', sgst);
  // console.log('vat', vat);
  // console.log('subtotal', subtotal);
  // console.log('totalToPay', totalToPay);


  // Get token on component mount
  useEffect(() => {
    const fetchToken = async () => {
      setIsLoadingToken(true);
      try {
        // console.log('[ReviewOrder] Fetching auth token...');
        const token = await getAuthToken(); // Will get new token or use existing if valid
        setAuthToken(token);
        // console.log('[ReviewOrder] Token ready');
      } catch (error) {
        // console.error('[ReviewOrder] Failed to get auth token:', error);
        toast.error('Unable to initialize. Please refresh the page.');
      } finally {
        setIsLoadingToken(false);
      }
    };

    fetchToken();
  }, []); // Only run once on mount

  // CR-2026-12-19-001 B2: full delivery check (distance + gross itemTotal, D1/Q5). Returns final status.
  const runDeliveryCheck = async () => {
    const seq = ++deliveryCheckSeqRef.current;
    const apply = (next) => {
      if (seq === deliveryCheckSeqRef.current) setDeliveryCheck(next);
      return next.status;
    };
    if (!deliveryAddress?.latitude || !deliveryAddress?.longitude) {
      return apply({ status: 'no_address', requiredMin: null, shortfall: 0 }); // D4
    }
    setDeliveryCheck(prev => ({ ...prev, status: 'checking' }));
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    try {
      const MANAGE_BASE_URL = process.env.REACT_APP_IMAGE_BASE_URL || 'https://manage.mygenie.online';
      const res = await fetch(`${MANAGE_BASE_URL}/api/v1/config/distance-api-new`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          destination_lat: String(deliveryAddress.latitude),
          destination_lng: String(deliveryAddress.longitude),
          restaurant_id: String(restaurantId),
          order_value: String(itemTotal || 0),
        }),
      });
      const data = await res.json();
      if (data?.shipping_status === 'Yes') {
        if (seq === deliveryCheckSeqRef.current) setDeliveryCharge(parseFloat(data.shipping_charge) || 0);
        return apply({ status: 'ok', requiredMin: data.required_min_order_value ?? null, shortfall: 0 });
      }
      if (data?.delivery_unavailable_reason === 'minimum_order_not_met') {
        const requiredMin = parseFloat(data.required_min_order_value) || 0;
        return apply({ status: 'min_order', requiredMin, shortfall: Math.max(0, requiredMin - (itemTotal || 0)) });
      }
      if (data?.delivery_unavailable_reason === 'distance_not_serviceable' || data?.delivery_area_available === false) {
        return apply({ status: 'not_serviceable', requiredMin: null, shortfall: 0 });
      }
      return apply({ status: 'error', requiredMin: null, shortfall: 0 });
    } catch {
      return apply({ status: 'error', requiredMin: null, shortfall: 0 }); // Q2: block on failure/timeout
    } finally {
      clearTimeout(timeoutId);
    }
  };

  // BUG-2026-02-XX-001 Plan R3 (extended by CR-2026-12-19-001 B3): re-check on order total / address change.
  // Non-delivery order types return immediately — zero API calls.
  useEffect(() => {
    if (scannedOrderType !== 'delivery') return;
    if (!restaurantId) return;

    if (deliveryChargeTimerRef.current) clearTimeout(deliveryChargeTimerRef.current);
    setDeliveryCheck(prev => ({ ...prev, status: 'checking' }));
    deliveryChargeTimerRef.current = setTimeout(runDeliveryCheck, 500);

    return () => {
      if (deliveryChargeTimerRef.current) clearTimeout(deliveryChargeTimerRef.current);
    };
  // BUG-2026-02-XX-001 Plan R5: scannedOrderType in deps (null → 'delivery' transition on mount).
  // CR-2026-12-19-001: subtotal → itemTotal (previous + new items, gross).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemTotal, deliveryAddress, scannedOrderType]);

  // CR-2026-12-19-001 B4: delivery orders can only be placed after a passing check
  const deliveryBlocked = scannedOrderType === 'delivery' && deliveryCheck.status !== 'ok';

  // Auto-redirect if cart is empty — counts down 10→0 then goes to LandingPage
  useEffect(() => {
    if (totalItems === 0) {
      setCountdown(10);

      const tickInterval = setInterval(() => {
        setCountdown(prev => (prev > 0 ? prev - 1 : 0));
      }, 1000);

      const redirectTimer = setTimeout(() => {
        if (restaurantId) {
          if (isMultiMenu) {
            navigate(`/${restaurantId}/stations`, { replace: true });
          } else {
            navigate(`/${restaurantId}/menu`, { replace: true });
          }
        }
      }, 10000); // 10 seconds = 10000ms

      return () => {
        clearInterval(tickInterval);
        clearTimeout(redirectTimer);
      };
    }
  }, [totalItems, navigate, restaurantId, isMultiMenu]);

  // Handle back button click
  const handleBackClick = () => {
    if (restaurantId) {
      if (isMultiMenu) {
        navigate(`/${restaurantId}/menu/${stationId}`);
      } else {
        navigate(`/${restaurantId}/menu`);
      }
    }
  };

  // Handle navigate to menu — routes through LandingPage so business logic
  // (check table status → Edit Order or Browse Menu) is always applied.
  const handleNavigateToMenu = () => {
    if (restaurantId) {
      if (isMultiMenu) {
        navigate(`/${restaurantId}/stations`, { replace: true });
      } else {
        navigate(`/${restaurantId}`, { replace: true });
      }
    }
  };

  // Handle loyalty points redemption
  // CR-2026-10-09-003: replaced client-side G3 cap calculation with CRM server-authoritative max-redeemable
  const handleUsePoints = () => {
    // CR-2026-10-09-002 D2=(a): block if active coupon is not stackable with loyalty
    if (appliedCouponCode && !couponStackable) {
      toast.error('Remove coupon first to use points');
      return;
    }
    if (!maxRedeemable?.ok) return;
    setPointsToRedeem(maxRedeemable.max_points_redeemable);
    setPointsDiscount(maxRedeemable.max_discount_value);
    setIsUsingPoints(true);
  };

  // Handle remove points redemption
  const handleRemovePoints = () => {
    setPointsToRedeem(0);
    setPointsDiscount(0);
    setIsUsingPoints(false);
  };

  // CR-2026-10-09-002: coupon validation and application
  // CR-2026-10-11-008: anonymous path + two-step flow + full 8-code error map
  const handleApplyCoupon = async (overrideCode = null) => { // CR-2026-10-11-009: overrideCode for tap-to-apply
    const codeToUse = (overrideCode || couponCode).trim();
    if (!codeToUse || isEditMode) return;
    setCouponLoading(true);
    setCouponError('');
    const applyValidResult = (data) => {
      setCouponDiscount(data.computed_discount);
      setAppliedCouponCode(data.code);
      setAppliedCouponTitle(data.title || data.code);
      const stackable = data.stackable_with_loyalty !== false;
      setCouponStackable(stackable);
      lastValidatedSubtotal.current = subtotal; // CR-2026-10-12-002 B8
      // D2=(a): non-stackable coupon auto-removes loyalty points
      if (!stackable && isUsingPoints) {
        handleRemovePoints();
        toast('Coupon applied — loyalty points removed (cannot stack)');
      } else {
        toast.success(`Coupon applied — ₹${data.computed_discount.toFixed(0)} off`);
      }
    };
    try {
      const channel = scannedOrderType === 'dinein' ? 'dine_in' : (scannedOrderType || 'dine_in');
      const activeToken = crmToken || null;
      // CR-2026-10-11-008: pass restaurantId for anonymous path; authenticated path ignores it
      const data = await crmValidateCoupon(activeToken, codeToUse, subtotal, channel, activeToken ? null : numericRestaurantId, buildCrmItems(cartItems)); // CR-2026-10-11-009 · CR-2026-10-12-002: items[]
      if (data?.valid) {
        applyValidResult(data);
      } else if (!activeToken && data?.error?.code === 'CUSTOMER_REQUIRED') {
        // CR-2026-10-11-008: two-step flow — acquire token silently then re-validate
        try {
          const userId = buildUserId(numericRestaurantId);
          const authResult = await crmSkipOtpWithRetry(customerPhone, userId, customerName);
          setCrmAuth(authResult.token, authResult.customer, numericRestaurantId);
          const step2Data = await crmValidateCoupon(authResult.token, codeToUse, subtotal, channel, null, buildCrmItems(cartItems)); // CR-2026-10-11-009 · CR-2026-10-12-002: items[]
          if (step2Data?.valid) {
            applyValidResult(step2Data);
          } else {
            const msg = COUPON_ERROR_MAP[step2Data?.error?.code] || step2Data?.error?.detail || 'Coupon not valid'; // CR-2026-10-11-008 · CR-2026-10-12-002: map takes priority over raw CRM detail
            setCouponError(msg);
          }
        } catch {
          setCouponError(COUPON_ERROR_MAP.CUSTOMER_REQUIRED);
        }
      } else {
        const msg = COUPON_ERROR_MAP[data?.error?.code] || data?.error?.detail || 'Coupon not valid'; // CR-2026-10-11-008 · CR-2026-10-12-002: map takes priority over raw CRM detail
        setCouponError(msg);
      }
    } catch (err) {
      const msg = err?.status === 429 ? 'Too many attempts. Please try again shortly.' : 'Coupon not recognized for online orders.'; // CR-2026-10-11-001 D1
      toast.error(msg);
    } finally {
      setCouponLoading(false);
    }
  };

  const handleRemoveCoupon = () => {
    setCouponDiscount(0);
    setAppliedCouponCode('');
    setAppliedCouponTitle('');
    setCouponStackable(true);
    setCouponError('');
    autoAppliedCode.current = null;            // CR-2026-10-12-002
    lastValidatedSubtotal.current = null;      // CR-2026-10-12-002
  };

  // CR-2026-10-11-009: tap a coupon from discovery list — pre-fill code and apply immediately
  const handleTapCoupon = (code) => {
    setCouponCode(code);
    setCouponError('');
    handleApplyCoupon(code);
  };

  // CR-2026-10-12-002 D-AUTO + D-LOYALTY(L-A): auto-apply CRM recommended coupon once per mount,
  // unless the diner can redeem points now and the coupon is non-stackable → badge only.
  useEffect(() => {
    if (autoApplyAttempted.current || !recommendedCode || isEditMode) return;
    if (appliedCouponCode || couponCode.trim() || isUsingPoints || couponLoading) return;
    if (crmToken && maxRedeemableLoading) return;                       // wait for loyalty answer
    const rec = couponList.find(c => c.code === recommendedCode);
    if (!rec) return;
    autoApplyAttempted.current = true;
    if (maxRedeemable?.ok === true && rec.stackable_with_loyalty === false) return; // L-A: badge instead
    autoAppliedCode.current = recommendedCode;
    handleTapCoupon(recommendedCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recommendedCode, couponList, maxRedeemable, maxRedeemableLoading, crmToken]);

  // CR-2026-10-12-002 B8: keep an applied coupon truthful when the cart changes (debounced); remove if it no longer qualifies.
  useEffect(() => {
    if (!appliedCouponCode || isEditMode || couponLoading) return;
    if (lastValidatedSubtotal.current === subtotal) return;
    const timer = setTimeout(async () => {
      try {
        const channel = scannedOrderType === 'dinein' ? 'dine_in' : (scannedOrderType || 'dine_in');
        const data = await crmValidateCoupon(crmToken || null, appliedCouponCode, subtotal, channel,
          crmToken ? null : numericRestaurantId, buildCrmItems(cartItems));
        lastValidatedSubtotal.current = subtotal;
        if (data?.valid) {
          setCouponDiscount(data.computed_discount);
        } else {
          const why = COUPON_ERROR_MAP[data?.error?.code] || 'no longer valid for this cart';
          const code = appliedCouponCode;
          handleRemoveCoupon();
          toast(`Coupon ${code} removed — ${why}`);
        }
      } catch {
        // network / 429: keep current discount
      }
    }, 500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtotal, appliedCouponCode]);

  // Handle place order
  const handlePlaceOrder = async () => {
    // CR-2026-05-30-002 — Guard C3 (Place/Update Order).
    // Final defence: even if C1/C2 were bypassed (e.g. customer arrived from a
    // deep link to /review-order, or admin flipped the flag mid-session),
    // refuse to submit a non-QR order.
    {
      const policy = shouldBlockNonQrOrder(
        {
          restaurantId,
          isScanned,
          scannedTableId,
          scannedRoomOrTable,
          scannedOrderType,
          isEditMode,
        },
        { allowNonQrOrders }
      );
      // BUG-2026-10-06-001: record the decision on both paths when enforced.
      if (allowNonQrOrders === false) {
        postNonQrBlock(
          buildNonQrBlockPayload(
            { restaurantId, scannedRoomOrTable, scannedTableId, isEditMode, isAuthenticated },
            'place_order',
            policy
          )
        );
      }
      if (policy.block) {
        clearCart();
        setShowNonQrBlockModal(true);
        return;
      }
    }

    // CR-2026-08-06-001: Channel time gate — hard block if channel is currently closed
    {
      const _chCfg = { deliveryShifts, takeawayShifts, dineInShifts, roomShifts, walkinShifts, restaurantShifts, restaurantOpen };
      if (!isChannelOpen(scannedOrderType || 'dinein', _chCfg)) {
        const opensAt = getChannelNextOpenTime(scannedOrderType || 'dinein', _chCfg);
        const chLabel =
          scannedOrderType === 'delivery' ? 'Delivery' :
          scannedOrderType === 'takeaway' ? 'Takeaway' :
          scannedOrderType === 'room'     ? 'Room service' :
          scannedOrderType === 'walkin'   ? 'Walk-in orders' : 'Ordering';
        toast.error(
          opensAt
            ? `${chLabel} is unavailable right now. Opens at ${opensAt}.`
            : `${chLabel} is currently unavailable.`,
          { duration: 4000 }
        );
        return;
      }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // CR Phase-1 — Room Scanner Safety Guard (pre-submit)
    // ─────────────────────────────────────────────────────────────────────────
    // For QR flows where URL says `type=room`, prevent the silent
    // table_id='0' fallback at line ~949 from leaking a room order to WC.
    //
    // 716 NATURAL EXCLUSION: 716 uses manual room selection (no QR scan).
    // For 716, scannedRoomOrTable is null when entered via direct URL, so
    // this guard does NOT fire. For 716 with an actual room QR scan,
    // scannedTableId is valid and the guard passes through. Either way,
    // 716's existing dedicated block immediately below remains the source
    // of truth for 716.
    if (
      String(restaurantId) !== '716' &&
      scannedRoomOrTable === 'room' &&
      !hasAssignedTable(scannedTableId)
    ) {
      toast.error('Room context lost. Please rescan the QR code.');
      return;
    }

    // Restaurant 716 (Hyatt Centric): room selection is mandatory for every new order, no fallback.
    if (String(restaurantId) === '716') {
      if (!String(tableNumber || '').trim() || !hasAssignedTable(tableNumber)) {
        toast('Please select your Room');
        return;
      }
    } else if (isMultiMenu && hasAssignedTable(scannedTableId)) {
      // Phase 1: Table was scanned — it's auto-filled, no manual validation needed
    } else if (isMultiMenu && !hasAssignedTable(scannedTableId) && isDineInOrRoom(scannedOrderType) && !scannedOrderType) {
      // Legacy: multi-menu with no QR scan and no orderType — require manual table selection
      if (!roomOrTable) {
        toast('Please Select Your Room or Table');
        return;
      }
      if (!String(tableNumber || '').trim()) {
        const message = roomOrTable === 'room'
          ? 'Please Enter Your Room Number'
          : 'Please Enter Your Table Number';
        toast(message);
        return;
      }
    }
    // Walk-in (dinein/takeaway/delivery with no tableId) — no table validation needed

    // Validate phone number only if provided (optional field)
    if (customerPhone && customerPhone.trim() !== '' && !isPhoneNumberValid) {
      setShowPhoneError(true);
      toast.error('Please enter a valid 10-digit phone number');
      return;
    }

    // CR-2026-09-07-001: Layer 3 pre-submission cache-check.
    // BUG-2026-10-14-001: skip when inventory not enforced (negative-stock mode)
    if (inventoryEnforced) {
      const cachedMenu = queryClient.getQueryData(['menuSections', restaurantId, stationId]) || [];
      const stockProblems = [];
      for (const cartItem of cartItems) {
        const foodId = String(cartItem.itemId);
        let cachedItem = null;
        outer: for (const section of cachedMenu) {
          for (const it of (section.items || [])) {
            if (String(it.id) === foodId) { cachedItem = it; break outer; }
          }
        }
        if (!cachedItem) continue; // cache miss — Layer 3 (422) backstop handles it
        if (cachedItem.stock_out === 'Y') {
          stockProblems.push({ type: 'oos', name: cartItem.item?.name || 'Item' });
        } else if (
          cachedItem.food_stock !== null &&
          cachedItem.food_stock > 0 &&
          cartItem.quantity > cachedItem.food_stock
        ) {
          stockProblems.push({
            type: 'low',
            name: cartItem.item?.name || 'Item',
            available: cachedItem.food_stock,
            inCart: cartItem.quantity,
          });
        }
      }
      if (stockProblems.length > 0) {
        const parts = stockProblems.map(p =>
          p.type === 'oos'
            ? `${p.name} is sold out`
            : `Only ${p.available} ${p.name} available (you have ${p.inCart})`
        );
        const msg = stockProblems.length === 1
          ? (stockProblems[0].type === 'oos'
              ? `"${stockProblems[0].name}" is sold out. Please remove it from your cart to continue.`
              : `Only ${stockProblems[0].available} "${stockProblems[0].name}" available. You have ${stockProblems[0].inCart} in your cart.`)
          : `Some items need attention: ${parts.join(' · ')}`;
        toast.error(msg, { duration: 6000 });
        return;
      }
    }

    // SECURITY FIX 1: Synchronous double-click guard.
    // Placed AFTER validation so early returns don't permanently lock the ref.
    // React's setState is async — setIsPlacingOrder(true) doesn't disable the button
    // until the next render cycle. A fast double-click can bypass the disabled check.
    // This ref check is synchronous and blocks any concurrent invocation immediately.
    if (isPlacingOrderRef.current) return;
    isPlacingOrderRef.current = true;
    orderDispatchedRef.current = false; // Reset dispatch tracker for this attempt

    // CR-2026-12-19-001 B7 (Q6): final delivery check before any placeOrder / Razorpay dispatch
    if (scannedOrderType === 'delivery') {
      if (deliveryChargeTimerRef.current) clearTimeout(deliveryChargeTimerRef.current);
      const finalStatus = await runDeliveryCheck();
      if (finalStatus !== 'ok') {
        isPlacingOrderRef.current = false;
        return;
      }
    }

    // BUG-2026-11-26-001-P2: APS capture — use isAPS helper (before clearCart())
    const apsPassFoodIds = cartItems
      .filter(ci => isAPS(ci.item))
      .map(ci => String(ci.item?.id || ci.item?.food_id || ''))
      .filter(Boolean);
    const apsPassCount = cartItems
      .filter(ci => isAPS(ci.item))
      .reduce((s, ci) => s + (ci.quantity || 1), 0);

    // BUG-2026-11-26-001-P6: in edit mode, also include APS items from previousOrderItems.
    // previousOrderItems have no `aps` field (stripped by transformer); use unitPrice<=1 instead
    // — same pattern as LandingPage.jsx RC-1.
    const prevApsIds = isEditMode
      ? (previousOrderItems || [])
          .filter(pi => parseFloat(pi.unitPrice ?? pi.price) <= 1)
          .map(pi => String(pi.foodId))
          .filter(Boolean)
      : [];
    const prevApsCount = isEditMode
      ? (previousOrderItems || [])
          .filter(pi => parseFloat(pi.unitPrice ?? pi.price) <= 1)
          .reduce((s, pi) => s + (pi.quantity || 1), 0)
      : 0;
    const finalApsPassFoodIds = [...apsPassFoodIds, ...prevApsIds].filter(Boolean);
    const finalApsPassCount   = apsPassCount + prevApsCount;

    // BUG-2026-11-26-001-P2 gap: expected unit price per APS food ID at order time
    // = APS base (₹1) + customer-selected variations + customer-selected addons (per unit).
    // Passed to OrderSuccess so it can widen the APS mask threshold beyond ₹1.
    // MAX across same foodId handles the same item ordered with different variation/addon combos.
    // Additive — zero existing fields changed. POS payload is unchanged.
    const apsItemUnitPrices = {};
    cartItems
      .filter(ci => isAPS(ci.item))
      .forEach(ci => {
        const fid = String(ci.item?.id || ci.item?.food_id || '');
        if (fid) {
          const up = calculateCartItemPrice(ci); // base + variationsTotal + addonsTotal
          apsItemUnitPrices[fid] = Math.max(apsItemUnitPrices[fid] || 0, up);
        }
      });

    // Clear phone error if phone is empty (optional)
    if (!customerPhone || customerPhone.trim() === '') {
      setShowPhoneError(false);
    }

    // Check if token is expired and get new one if needed
    let token = authToken;

    if (!token || isTokenExpired()) {
      setIsLoadingToken(true);
      try {
        // console.log('[ReviewOrder] Token expired or missing, fetching new token...');
        token = await getAuthToken();
        setAuthToken(token);
        // console.log('[ReviewOrder] New token obtained');
      } catch (error) {
        // console.error('[ReviewOrder] Failed to get token:', error);
        toast.error('Session expired. Please refresh the page and try again.');
        setIsLoadingToken(false);
        isPlacingOrderRef.current = false;
        return;
      } finally {
        setIsLoadingToken(false);
      }
    }

    // === CA-008 Phase 2: Shared Razorpay checkout function ===
    // Defined BEFORE try/catch so it's accessible in both main flow and 401 retry flow
    const openRazorpayCheckout = async (orderResponse, label = 'Razorpay') => {
      logger.razorpay(`[${label}] Payment required:`, {
        razorpay_id: orderResponse.razorpay_id,
        razorpay_key: restaurant.razorpay.razorpay_key,
        order_id: orderResponse.order_id,
        total_amount: orderResponse.total_amount
      });

      const createOrderResponse = await fetchWithTimeout(ENDPOINTS.RAZORPAY_CREATE_ORDER(), {
        method: 'POST',
        headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_id: String(orderResponse.order_id) })
      }, DEFAULT_WRITE_TIMEOUT_MS); // CR-2026-02-XX-001 — 15 s write (POS)

      const razorpayOrder = await createOrderResponse.json();
      logger.razorpay(`[${label}] Create order response:`, razorpayOrder);

      if (razorpayOrder.error) {
        throw new Error(razorpayOrder.message || 'Failed to create Razorpay order');
      }

      const billSummary = buildBillSummary({ itemTotal, pointsDiscount, pointsToRedeem, couponDiscount, subtotalAfterDiscount, serviceCharge, finalSubtotal, itemCgst, itemSgst, scCgst, scSgst, finalCgst, finalSgst, finalVat, finalTotalTax, gstRate, vatRate, scGstRate, roundedTotal, hasRoundingDiff, totalToPay });

      const options = {
        key: razorpayOrder.key || restaurant.razorpay.razorpay_key,
        amount: razorpayOrder.amount_in_paise || (orderResponse.total_amount * 100),
        currency: 'INR',
        name: restaurant?.name || 'Restaurant',
        description: `Order #${orderResponse.order_id}`,
        order_id: razorpayOrder.order_id,
        handler: function (paymentResponse) {
          logger.razorpay(`[${label}] Payment success:`, paymentResponse);
          clearCart();
          // Restaurant 716: every new order must require a fresh room selection.
          if (String(restaurantId) === '716') {
            setTableNumber('');
            setRoomOrTable('room');
          }
          navigate(`/${restaurantId}/order-success`, {
            state: {
              orderData: {
                orderId: orderResponse.order_id,
                totalToPay: orderResponse.total_amount,
                paymentId: paymentResponse.razorpay_payment_id,
                razorpayOrderId: paymentResponse.razorpay_order_id,
                razorpaySignature: paymentResponse.razorpay_signature,
                isPaid: true,
                isEditedOrder: isEditMode,
                billSummary,
                apsItemFoodIds: finalApsPassFoodIds, // BUG-2026-11-26-001 P6
                apsCount: finalApsPassCount,
                displayTotal: roundedTotalDisplay,          // BUG-2026-11-26-001-P2
                displayBillSummary: hasCartAPS ? { itemTotal: itemTotalDisplay, subtotal: finalSubtotalDisplay, grandTotal: roundedTotalDisplay, serviceCharge: serviceChargeDisplay, cgst: itemCgstDisplay, sgst: itemSgstDisplay, scCgst: scCgstDisplay, scSgst: scSgstDisplay } : null,
              }
            }
          });
        },
        prefill: {
          name: customerName || '',
          contact: customerPhone || ''
        },
        theme: {
          color: restaurant?.primaryColor || DEFAULT_THEME.primaryColor
        },
        modal: {
          ondismiss: function () {
            logger.razorpay(`[${label}] Payment modal dismissed`);
            toast.error('Payment cancelled');
            setIsPlacingOrder(false);
            isPlacingOrderRef.current = false;
            orderDispatchedRef.current = false;
          }
        }
      };

      const razorpay = new window.Razorpay(options);
      razorpay.open();
    };

    // Place order or Update order (if in edit mode)
    setIsPlacingOrder(true);
    let response; // BUG-2026-09-08-001: must be outside try{} so catch{} can read it
    try {
      // Phase 1: Table ID only when a specific table was scanned. All others get '0'.
      const finalTableId = hasAssignedTable(scannedTableId)
        ? scannedTableId
        : (isMultiMenu && tableNumber && hasAssignedTable(tableNumber) ? tableNumber : '0');

      // Restaurant 716: room pick is mandatory, never send '0' to POS.
      if (String(restaurantId) === '716' && !hasAssignedTable(finalTableId)) {
        toast('Please select your Room');
        setIsPlacingOrder(false);
        isPlacingOrderRef.current = false;
        return;
      }

      // Check if we're in edit mode
      if (isEditMode && editingOrderId) {
        // ═══ BUG-039 FIX: Set orderDispatchedRef before edit order API call ═══
        // Same as new order flow — if network drops during updateCustomerOrder,
        // catch block will show duplicate-prevention warning instead of generic error
        orderDispatchedRef.current = true;
        
        // FIRST: Check if table is still occupied before updating
        if (finalTableId && String(finalTableId) !== '0') {
          try {
            const tableStatus = await checkTableStatus(finalTableId, restaurantId, token);
            
            // If table is FREE, redirect to landing page for fresh order
            if (!tableStatus.isOccupied || !tableStatus.orderId) {
              clearEditMode();
              clearCart();
              toast('Table is now free. Redirecting to start fresh order.', { icon: 'ℹ️' });
              setIsPlacingOrder(false);
              isPlacingOrderRef.current = false;
              navigate(`/${restaurantId}`, { replace: true });
              return;
            }
          } catch (tableCheckErr) {
            logger.error('table', 'Table status check failed:', tableCheckErr);
            // Continue with order on error (fail-safe)
          }
        }

        // VERIFY: Check if original order is still active before updating
        try {
          const currentOrderDetails = await getOrderDetails(editingOrderId);
          if (currentOrderDetails.fOrderStatus === 3 || currentOrderDetails.fOrderStatus === 6) {
            // Order is cancelled or paid - can't update, clear edit mode and place as new
            toast('Order has been completed. Placing as new order.', { icon: 'ℹ️' });
            clearEditMode();
            // Don't return - fall through to place new order
          } else {
            // Order is still active - proceed with update
            response = await updateCustomerOrder({
              orderId: editingOrderId,
              cartItems,
              restaurantId,
              tableId: finalTableId,
              orderType: scannedOrderType || 'dinein',
              paymentType: 'postpaid',
              orderNote: specialInstructions,
              authToken: token,
              customerName,
              customerPhone: customerPhone || '',
              totalToPay: roundedTotal,
              subtotal: subtotalAfterDiscount,
              totalTax: finalTotalTax,
              pointsDiscount,
              pointsRedeemed: pointsToRedeem,
              // SC fields (SERVICE_CHARGE_MAPPING CR)
              serviceCharge,
              gstOnServiceCharge,
              itemTotal,
              finalSubtotal,
              // Multi-menu parity additions (478 contract alignment)
              totalGstTaxAmount: finalCgst + finalSgst,
              totalVatTaxAmount: finalVat,
              gstEnabled: isGstEnabledForSc,
              // D-5 (DELIVERY_CHARGE_GATING CR): wire gated delivery charge to edit-order writer (consumed by D-6)
              deliveryCharge: effectiveDeliveryCharge,
              // ROUND_UP_PAYLOAD_GAP fix — propagate computed round-off diff
              roundUpAmount,
            });

            // Clear edit mode after successful update
            clearEditMode();
            
            toast.success('Order updated successfully!');
          }
        } catch (orderCheckErr) {
          logger.error('order', 'Failed to verify order status:', orderCheckErr);
          // On error, try to update anyway (fail-safe)
          response = await updateCustomerOrder({
            orderId: editingOrderId,
            cartItems,
            restaurantId,
            tableId: finalTableId,
            orderType: scannedOrderType || 'dinein',
            paymentType: 'postpaid',
            orderNote: specialInstructions,
            authToken: token,
            customerName,
            customerPhone: customerPhone || '',
            totalToPay: roundedTotal,
            subtotal: subtotalAfterDiscount,
            totalTax: finalTotalTax,
            pointsDiscount,
            pointsRedeemed: pointsToRedeem,
            // SC fields (SERVICE_CHARGE_MAPPING CR)
            serviceCharge,
            gstOnServiceCharge,
            itemTotal,
            finalSubtotal,
            // Multi-menu parity additions (478 contract alignment)
            totalGstTaxAmount: finalCgst + finalSgst,
            totalVatTaxAmount: finalVat,
            gstEnabled: isGstEnabledForSc,
            // D-5 (DELIVERY_CHARGE_GATING CR): wire gated delivery charge to edit-order writer (consumed by D-6)
            deliveryCharge: effectiveDeliveryCharge,
            // ROUND_UP_PAYLOAD_GAP fix — propagate computed round-off diff
            roundUpAmount,
          });
          clearEditMode();
          toast.success('Order updated successfully!');
        }
      }
      
      // Place new order (either not in edit mode, or edit mode was cleared due to paid/cancelled order)
      if (!response) {
        // CRITICAL HARDCODING: Restaurant 716 (Hyatt Centric) allows multiple orders per table
        // Skip table status check for 716 - they don't use edit order flow
        // See: CODE_AUDIT.md Section 11 for documentation
        const skipTableCheckFor716 = String(restaurantId) === '716';
        
        // NEW: Check table status before placing new order (prevent duplicate orders)
        // Skip for restaurant 716 which allows multiple orders on same table
        if (!skipTableCheckFor716 && finalTableId && String(finalTableId) !== '0') {
          try {
            const tableStatus = await checkTableStatus(finalTableId, restaurantId, token);
            if (tableStatus.isOccupied && tableStatus.orderId) {
              // Table already has an active order - block new order
              toast.error('This table already has an active order. Please edit the existing order instead.');
              setIsPlacingOrder(false);
              isPlacingOrderRef.current = false;
              navigate(`/${restaurantId}`);
              return;
            }
          } catch (tableCheckErr) {
            logger.error('table', 'Table status check failed:', tableCheckErr);
            // Continue with order on error (fail-safe)
          }
        }

        // CR-2026-06-17-003 APP-12: Pre-place-order availability validation
        // Force-refresh the menu cache (APP-13 dependency) before validating.
        try {
          await queryClient.refetchQueries({ queryKey: ['menuSections', restaurantId, stationId] });
        } catch (refetchErr) {
          logger.warn('order', 'Menu refetch failed, using cached data:', refetchErr);
        }
        const freshMenuData = queryClient.getQueryData(['menuSections', restaurantId, stationId]) || [];
        const itemLookup = new Map();
        for (const section of freshMenuData) {
          for (const item of (section.items || [])) {
            itemLookup.set(String(item.id), { ...item, _categoryId: section.categoryId || section.category_id });
          }
        }

        const blockedItems = cartItems.filter(ci => {
          const item = itemLookup.get(String(ci.itemId || ci.id));
          if (!item) return false; // unknown items: don't block
          const catTiming = categoryTimings?.[item._categoryId];
          const itmTiming = itemTimings?.[String(ci.itemId || ci.id)];
          return !isItemAvailable(item, currentTimeInSeconds, { categoryTiming: catTiming, itemTiming: itmTiming });
        });

        if (blockedItems.length > 0) {
          const names = blockedItems.map(b => b.name).join(', ');
          toast.error(`Some items are no longer available and were removed from your order: ${names}. Please review and try again.`, {
            duration: 6000,
          });
          blockedItems.forEach(b => removeFromCart(b.cartId || b.id));
          setIsPlacingOrder(false);
          isPlacingOrderRef.current = false;
          return;
        }
        // END CR-2026-06-17-003 APP-12

        // Place new order
        // SECURITY: Mark that the API call is about to be dispatched.
        // If a network error occurs (no response), this flag tells the catch block
        // that the request may have reached the server even though we got no response.
        orderDispatchedRef.current = true;
        
        // Check if GST is enabled at restaurant level
        const isGstEnabled = restaurant?.gst_status === true || restaurant?.gst_status === 'Yes';
        
        // Determine payment type based on user selection (FEAT-001)
        // 'online' → 'prepaid' (Razorpay), 'cod' → 'postpaid'
        // BUG-2026-10-25-001: zero-amount orders (loyalty/coupon fully covers bill) skip payment gateway
        const isZeroAmount = roundedTotal <= 0;
        const selectedPaymentType = (!isZeroAmount && paymentMethod === 'online') ? 'prepaid' : 'postpaid';
        const shouldTriggerRazorpay = !isZeroAmount && paymentMethod === 'online' && hasRazorpayKey;
        
        // DEBUG: Log payment configuration before placing order
        logger.order('[FEAT-001] Payment Config:', {
          paymentMethod,
          selectedPaymentType,
          shouldTriggerRazorpay,
          hasRazorpayKey,
          codEnabled,
          onlinePaymentEnabled,
          restaurantId,
          tableId: finalTableId
        });
        
        response = await placeOrder({
          cartItems,
          customerName,
          customerPhone: customerPhone || '',
          tableNumber: finalTableId,
          specialInstructions,
          couponCode: appliedCouponCode,  // CR-2026-10-11-001: send CRM-validated code only, not raw input
          couponDiscount,                  // CR-2026-10-09-002
          couponTitle: appliedCouponTitle, // CR-2026-10-09-002
          restaurantId,
          subtotal,
          totalToPay: roundedTotal,
          totalTax: finalTotalTax,
          orderType: scannedOrderType,
          isMultipleMenuType: isMultiMenu,
          token,
          // Points redemption
          pointsRedeemed: pointsToRedeem,
          pointsDiscount: pointsDiscount,
          // GST status
          gstEnabled: isGstEnabled,
          // Payment type based on user selection (FEAT-001)
          paymentType: selectedPaymentType,
          // Delivery address (Phase 3)
          deliveryAddress: deliveryAddress || null,
          deliveryCharge: effectiveDeliveryCharge,   // D-5 (DELIVERY_CHARGE_GATING CR): use D-2 gated value (0 on non-delivery)
          // SC fields (SERVICE_CHARGE_MAPPING CR)
          serviceCharge,
          gstOnServiceCharge,
          itemTotal,
          finalSubtotal,
          // Multi-menu parity additions (478 contract alignment)
          totalGstTaxAmount: finalCgst + finalSgst,
          totalVatTaxAmount: finalVat,
          // ROUND_UP_PAYLOAD_GAP fix — propagate computed round-off diff
          roundUpAmount,
        });
      }

      // DEBUG: Log full response to verify razorpay_id
      logger.order('[PlaceOrder Response]', response);

      // Check if Razorpay payment flow needed (only for online payment selection)
      // BUG-2026-10-25-001: backstop — never open Razorpay for zero-amount orders
      const shouldProcessRazorpay = roundedTotal > 0 && paymentMethod === 'online' && response?.razorpay_id && restaurant?.razorpay?.razorpay_key;
      
      if (shouldProcessRazorpay) {
        try {
          await openRazorpayCheckout(response, 'Razorpay');
          return; // Don't proceed to success page yet - wait for payment
        } catch (razorpayError) {
          logger.error('razorpay', 'Failed to create order:', razorpayError);
          toast.error('Payment initialization failed. Please try again.');
          setIsPlacingOrder(false);
          isPlacingOrderRef.current = false;
          return;
        }
      }

      // Clear cart after successful order (non-payment flow)
      clearCart();

      // Restaurant 716: every new order must require a fresh room selection.
      if (String(restaurantId) === '716') {
        setTableNumber('');
        setRoomOrTable('room');
      }

      // Navigate to success page with order data
      navigate(`/${restaurantId}/order-success`, {
        state: {
          orderData: {
            orderId: response?.order_id || editingOrderId || null,
            totalToPay: response?.total_amount || roundedTotal.toFixed(2),
            isEditedOrder: isEditMode,
            items: buildOrderItems(cartItems),
            previousItems: buildPreviousItems(previousOrderItems, isEditMode),
            billSummary: buildBillSummary({ itemTotal, pointsDiscount, pointsToRedeem, couponDiscount, subtotalAfterDiscount, serviceCharge, finalSubtotal, itemCgst, itemSgst, scCgst, scSgst, finalCgst, finalSgst, finalVat, finalTotalTax, gstRate, vatRate, scGstRate, roundedTotal, hasRoundingDiff, totalToPay }),
            apsItemFoodIds: finalApsPassFoodIds, // BUG-2026-11-26-001 P6
            apsCount: finalApsPassCount,
            apsItemUnitPrices,              // BUG-2026-11-26-001-P2 gap C
            displayTotal: roundedTotalDisplay,          // BUG-2026-11-26-001-P2
            displayBillSummary: hasCartAPS ? { itemTotal: itemTotalDisplay, subtotal: finalSubtotalDisplay, grandTotal: roundedTotalDisplay, serviceCharge: serviceChargeDisplay, cgst: itemCgstDisplay, sgst: itemSgstDisplay, scCgst: scCgstDisplay, scSgst: scSgstDisplay } : null,
          }
        }
      });

    } catch (error) {
      // console.error('[ReviewOrder] Failed to place order:', error);

      // SECURITY FIX 2: Network-loss duplicate order prevention.
      // If error.response is undefined, the request was sent but no response was received
      // (network drop, timeout, server crash mid-request). The order MAY have been processed
      // server-side. We must NOT silently retry or show a generic "try again" message —
      // doing so risks placing a duplicate order.
      // SECURITY FIX 2 (refined): Only flag true network loss.
      // Conditions, ALL must hold:
      //   (a) we dispatched the request (`orderDispatchedRef`),
      //   (b) we never received a response object back (`!response`),
      //   (c) axios reports no HTTP response (`!error.response`),
      //   (d) the error looks like a real transport-layer failure.
      // This avoids misclassifying post-success JS exceptions (e.g.
      // buildBillSummary / clearCart / navigate throwing AFTER placeOrder
      // resolved with a real order_id) as "network loss", which previously
      // showed the duplicate-order warning even though the order succeeded.
      const isTransportError =
        error?.isAxiosError === true ||
        error?.code === 'ECONNABORTED' ||
        error?.code === 'ERR_NETWORK' ||
        error?.code === 'ETIMEDOUT' ||
        error?.message === 'Network Error';
      const isTrueNetworkLoss =
        orderDispatchedRef.current &&
        !response &&
        !error?.response &&
        isTransportError;

      if (isTrueNetworkLoss) {
        toast.error(
          'Network error: your order request was sent but we lost the connection. ' +
          'Please check your order history before placing again to avoid duplicates.',
          { duration: 8000 }
        );
      } else if (error.response?.status === 401) {
        // 401 = server explicitly rejected auth BEFORE processing the order.
        // Safe to retry — the order was never created.
        try {
          // console.log('[ReviewOrder] Token expired during request, refreshing...');
          const newToken = await getAuthToken(true);
          setAuthToken(newToken);

          // Phase 1: Same table logic as main flow
          const retryTableId = hasAssignedTable(scannedTableId)
            ? scannedTableId
            : (isMultiMenu && tableNumber && hasAssignedTable(tableNumber) ? tableNumber : '0');

          // Restaurant 716: room pick is mandatory on retry too.
          if (String(restaurantId) === '716' && !hasAssignedTable(retryTableId)) {
            toast('Please select your Room');
            setIsPlacingOrder(false);
            isPlacingOrderRef.current = false;
            return;
          }

          let retryResponse;

          // Check if we're in edit mode for retry
          if (isEditMode && editingOrderId) {
            retryResponse = await updateCustomerOrder({
              orderId: editingOrderId,
              cartItems,
              restaurantId,
              tableId: retryTableId,
              orderType: scannedOrderType || 'dinein',
              paymentType: 'postpaid',
              orderNote: specialInstructions,
              authToken: newToken,
              customerName,
              customerPhone: customerPhone || '',
              totalToPay: roundedTotal,
              subtotal: subtotalAfterDiscount,
              totalTax: finalTotalTax,
              pointsDiscount,
              pointsRedeemed: pointsToRedeem,
              // SC fields (SERVICE_CHARGE_MAPPING CR)
              serviceCharge,
              gstOnServiceCharge,
              itemTotal,
              finalSubtotal,
              // Multi-menu parity additions (478 contract alignment)
              totalGstTaxAmount: finalCgst + finalSgst,
              totalVatTaxAmount: finalVat,
              gstEnabled: isGstEnabledForSc,
              // D-5 (DELIVERY_CHARGE_GATING CR): wire gated delivery charge to edit-order retry writer (consumed by D-6)
              deliveryCharge: effectiveDeliveryCharge,
              // ROUND_UP_PAYLOAD_GAP fix — propagate computed round-off diff
              roundUpAmount,
            });

            // Clear edit mode after successful update
            clearEditMode();
            
            toast.success('Order updated successfully!');
          } else {
            // BUG-041 FIX: Use paymentMethod (user's selection), NOT razorpay_key existence
            // BUG-2026-10-25-001: zero-amount orders skip payment gateway (retry path)
            const retryPaymentType = (roundedTotal > 0 && paymentMethod === 'online') ? 'prepaid' : 'postpaid';

            retryResponse = await placeOrder({
              cartItems,
              customerName,
              customerPhone: customerPhone || '',
              tableNumber: retryTableId,
              specialInstructions,
              couponCode: appliedCouponCode,  // CR-2026-10-11-001: send CRM-validated code only, not raw input
              couponDiscount,                  // CR-2026-10-11-003 (folded into CR-2026-10-12-002)
              couponTitle: appliedCouponTitle, // CR-2026-10-11-003
              restaurantId,
              orderType: scannedOrderType,
              subtotal,
              totalToPay: roundedTotal,
              totalTax: finalTotalTax,
              isMultipleMenuType: isMultiMenu,
              token: newToken,
              // Points redemption
              pointsRedeemed: pointsToRedeem,
              pointsDiscount: pointsDiscount,
              // BUG-041 FIX: payment type from user selection, not key existence
              paymentType: retryPaymentType,
              // SC fields (SERVICE_CHARGE_MAPPING CR)
              serviceCharge,
              gstOnServiceCharge,
              itemTotal,
              finalSubtotal,
              // Multi-menu parity additions (478 contract alignment)
              totalGstTaxAmount: finalCgst + finalSgst,
              totalVatTaxAmount: finalVat,
              gstEnabled: isGstEnabledForSc,
              // D-5 (DELIVERY_CHARGE_GATING CR): wire gated delivery charge to placeOrder retry
              deliveryCharge: effectiveDeliveryCharge,
              // ROUND_UP_PAYLOAD_GAP fix — propagate computed round-off diff
              roundUpAmount,
            });
          }

          // BUG-040 FIX: Check if Razorpay payment flow needed after 401 retry
          // BUG-2026-10-25-001: backstop — never open Razorpay for zero-amount orders (retry path)
          const shouldRetryRazorpay = roundedTotal > 0 && paymentMethod === 'online' && retryResponse?.razorpay_id && restaurant?.razorpay?.razorpay_key;

          if (shouldRetryRazorpay) {
            try {
              await openRazorpayCheckout(retryResponse, 'Razorpay-Retry');
              return; // Wait for payment
            } catch (razorpayError) {
              logger.error('razorpay', 'Retry failed:', razorpayError);
              toast.error('Payment initialization failed. Please try again.');
              setIsPlacingOrder(false);
              isPlacingOrderRef.current = false;
              return;
            }
          }

          // COD retry: navigate to success directly
          clearCart();

          // Restaurant 716: every new order must require a fresh room selection.
          if (String(restaurantId) === '716') {
            setTableNumber('');
            setRoomOrTable('room');
          }

          navigate(`/${restaurantId}/order-success`, {
            state: {
              orderData: {
                orderId: retryResponse?.order_id || editingOrderId || null,
                totalToPay: retryResponse?.total_amount || roundedTotal.toFixed(2),
                isEditedOrder: isEditMode,
                items: buildOrderItems(cartItems),
                previousItems: buildPreviousItems(previousOrderItems, isEditMode),
                billSummary: buildBillSummary({ itemTotal, pointsDiscount, pointsToRedeem, couponDiscount, subtotalAfterDiscount, serviceCharge, finalSubtotal, itemCgst, itemSgst, scCgst, scSgst, finalCgst, finalSgst, finalVat, finalTotalTax, gstRate, vatRate, scGstRate, roundedTotal, hasRoundingDiff, totalToPay }),
                apsItemFoodIds: finalApsPassFoodIds, // BUG-2026-11-26-001 P6
                apsCount: finalApsPassCount,
                apsItemUnitPrices,              // BUG-2026-11-26-001-P2 gap D
                displayTotal: roundedTotalDisplay,          // BUG-2026-11-26-001-P2
                displayBillSummary: hasCartAPS ? { itemTotal: itemTotalDisplay, subtotal: finalSubtotalDisplay, grandTotal: roundedTotalDisplay, serviceCharge: serviceChargeDisplay, cgst: itemCgstDisplay, sgst: itemSgstDisplay, scCgst: scCgstDisplay, scSgst: scSgstDisplay } : null,
              }
            }
          });

        } catch (retryError) {
          logger.error('order', 'Failed to place order after retry:', retryError);
          toast.error('Session expired. Please refresh the page and try again.');
        }
      } else if (error.isStockOut) {
        // CR-2026-09-07-001: Stock-out hard stop (Layer 3 backstop).
        // Fires when pre-submission cache-check missed a stale/absent item.
        // Do NOT navigate. Do NOT clearCart. Cart preserved so user can edit.
        const items = error.out_of_stock_items || [];
        const parts = items.map((i) =>
          i.type === 'addon'
            ? `${i.addon_name} (addon for ${i.food_name})`
            : i.food_name
        );
        const msg = items.length === 1
          ? (items[0].type === 'addon'
              ? `"${items[0].addon_name}" (addon for "${items[0].food_name}") is out of stock. Please update your cart.`
              : `"${items[0].food_name}" is out of stock. Please remove it from your cart.`)
          : `Some items are out of stock: ${parts.join(', ')}. Please update your cart.`;
        toast.error(msg, { duration: 6000 });
      } else {
        // Generic-error branch (also catches post-success JS exceptions now).
        // If `response.order_id` is already known, the server accepted the
        // order — navigate the user to Order Success rather than leaving them
        // on a stale Review Order screen with an unhelpful toast.
        const errorMessage = error.response?.data?.message ||
          error.response?.data?.errors?.message ||
          (isEditMode ? 'Failed to update order. Please try again.' : 'Failed to place order. Please try again.');

        if (response?.order_id) {
          logger.error('order', 'Post-place-order error (order_id received):', error, { orderId: response.order_id });
          // Best-effort cart cleanup — guarded so it can't re-throw and re-enter catch.
          try { clearCart(); } catch (_) { /* noop */ }
          navigate(`/${restaurantId}/order-success`, {
            state: {
              orderData: {
                orderId: response.order_id,
                totalToPay: response.total_amount || roundedTotal.toFixed(2),
                isEditedOrder: isEditMode,
                items: buildOrderItems(cartItems),
                previousItems: buildPreviousItems(previousOrderItems, isEditMode),
                apsItemFoodIds: finalApsPassFoodIds, // BUG-2026-11-26-001 P6
                apsCount: finalApsPassCount,
                apsItemUnitPrices,              // BUG-2026-11-26-001-P2 gap E
                displayTotal: roundedTotalDisplay,          // BUG-2026-11-26-001-P2
                displayBillSummary: hasCartAPS ? { itemTotal: itemTotalDisplay, subtotal: finalSubtotalDisplay, grandTotal: roundedTotalDisplay, serviceCharge: serviceChargeDisplay, cgst: itemCgstDisplay, sgst: itemSgstDisplay, scCgst: scCgstDisplay, scSgst: scSgstDisplay } : null,
              }
            }
          });
        } else {
          toast.error(errorMessage);
        }
      }
    } finally {
      isPlacingOrderRef.current = false;
      orderDispatchedRef.current = false;
      setIsPlacingOrder(false);
    }
  };

  // Show loading state if token is being fetched
  // if (isLoadingToken) {
  //   return (
  //     <div className="review-order-page">
  //       <div className="review-order-header">
  //         <button className="review-order-back-btn" onClick={handleBackClick}>
  //           <IoArrowBackOutline />
  //         </button>
  //         <h1 className="review-order-title">Order Review</h1>
  //       </div>
  //       <div className="review-order-loading">
  //         <p>Initializing...</p>
  //       </div>
  //     </div>
  //   );
  // }

  // Empty cart state
  if (totalItems === 0) {
    return (
      <div className="review-order-page">
        {/* <div className="review-order-header">
          <button className="review-order-back-btn" onClick={handleBackClick}>
            <IoArrowBackOutline />
          </button>
          <h1 className="review-order-title">Order Review</h1>
        </div> */}

        <div className="review-order-empty">
          <button
            className="review-order-empty-btn"
            onClick={handleNavigateToMenu}
          >
            Browse Menu
          </button>
          <p className="review-order-empty-redirect">
            Redirecting in <span className="review-order-countdown">{countdown}</span>
          </p>
          <div className="review-order-progress-track">
            <div
              className="review-order-progress-bar"
              style={{ width: `${(countdown / 10) * 100}%` }}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="review-order-page">
      <div className="review-order-page page-transition">
        {/* Header */}
        <div className="review-order-header">
          <button className="review-order-back-btn" onClick={handleBackClick}>
            <IoArrowBackOutline />
          </button>
          <h1 className="review-order-title">Order Review</h1>
        </div>



        <div className="review-order-content">

          {/* Table/Room Selection — CA-008 Phase 1: extracted to component */}
          <TableRoomSelector
            isScanned={isScanned}
            scannedTableId={scannedTableId}
            scannedTableNo={scannedTableNo}
            scannedRoomOrTable={scannedRoomOrTable}
            scannedOrderType={scannedOrderType}
            showTableInfo={showTableInfo}
            isMultiMenu={isMultiMenu}
            rooms={rooms}
            tables={tables}
            roomOrTable={roomOrTable}
            tableNumber={tableNumber}
            tablesLoading={tablesLoading}
            tablesError={tablesError}
            tablesErrorMessage={tablesErrorMessage}
            onRoomOrTableChange={handleRoomOrTableChange}
            onTableNumberChange={setTableNumber}
            restaurantId={restaurantId}
          />


          {/* Customer Details - configurable */}
          {!isMultiMenu && showCustomerDetails && (<>  <div className="review-order-section">
            <div className="review-order-section-header">
              <div className="review-order-section-title-icon"><IoPersonOutline size={16} /></div>
              <h2 className="review-order-section-title">Customer Details</h2>
            </div>
            <CustomerDetails
              name={customerName}
              phone={customerPhone}
              onNameChange={setCustomerName}
              onPhoneChange={setCustomerPhone}
              showPhoneError={showPhoneError}
              showName={showCustomerName}
              showPhone={showCustomerPhone}
              showTitle={false}
              readOnly={isCustomerDetailsLocked}
              lockHelperText={isCustomerDetailsLocked ? 'Fetched from checked-in room' : ''}
            />
          </div>
            <div className="review-order-divider"></div>

          </>
          )}

          {/* Divider after Customer Details */}
          {/* <div className="review-order-divider"></div> */}

          {/* Order Items - New items (editable) */}
          <div className="review-order-section">
            <div className="review-order-section-header">
              <div className="review-order-section-title-icon"><MdOutlineShoppingBag size={16} /></div>
              <h2 className="review-order-section-title">
                {isEditMode ? 'New Items' : 'Order Items'}
              </h2>
              <div className="review-order-items-badge">
                <span className="review-order-items-count">{totalItems} items</span>
              </div>
            </div>
            <div className="review-order-items-list">
              {cartItems.map((cartItem) => (
                <OrderItemCard key={cartItem.cartId} cartItem={cartItem} showCookingInstructions={showCookingInstructions} inventoryEnforced={inventoryEnforced} />
              ))}
              {/* Special Instructions inside items card */}
              {showSpecialInstructions && (
                <div className="review-order-special-inline">
                  <textarea
                    className="review-order-textarea-inline"
                    value={specialInstructions}
                    onChange={(e) => setSpecialInstructions(e.target.value)}
                    placeholder="Special Instructions..."
                    rows={1}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Divider after Order Items */}
          <div className="review-order-divider"></div>

          {/* CR-2026-11-25-003: Previously Ordered — collapsed by default in edit mode */}
          {isEditMode && previousOrderItems && previousOrderItems.length > 0 && (
            <>
              <PreviousOrderItems
                items={previousOrderItems}
                orderId={editingOrderId}
              />
              <div className="review-order-divider"></div>
            </>
          )}

          {/* Price Breakdown - with integrated Coupon & Loyalty */}
          {showPriceBreakdown && (
          <div className="review-order-section">
            <div className="review-order-section-header">
              <div className="review-order-section-title-icon"><RiFileList3Line size={16} /></div>
              <h2 className="review-order-section-title">Price Breakdown</h2>
            </div>
            
            {/* CR-2026-11-14-002: APS notice — display only, shown when cart has variable-price items */}
            {/* BUG-2026-11-26-001-P2: use hasCartAPS + apsCartItems */}
            {hasCartAPS && (
              <div className="review-aps-notice" data-testid="review-order-aps-notice">
                <span className="review-aps-notice-icon">ℹ</span>
                <span>
                  {apsCartItems.length === 1
                    ? 'One item has'
                    : `${apsCartItems.length} items have`
                  } variable pricing (APS). Final price confirmed at the counter.
                </span>
              </div>
            )}

            {/* BUG-2026-11-26-001-P2: placeholder removed — display vars computed above */}
            <div className="review-order-price-card">
              {/* CR-2026-11-25-003: Split price rows — edit mode only, display only, zero calc change */}
              {isEditMode && previousSubtotal > 0 && (
                <>
                  <div className="price-row price-row-new-additions" data-testid="row-new-additions">
                    <span className="price-label">New additions</span>
                    <span className="price-value price-value-new">
                      {/* BUG-2026-11-26-001-P2: APS price=0 display */}
                      {hasCartAPS
                        ? ((subtotal - apsUnitTotal) > 0
                            ? `₹${(subtotal - apsUnitTotal).toFixed(2)} + APS`
                            : 'APS')
                        : `₹${subtotal.toFixed(2)}`}
                    </span>
                  </div>
                  <div className="price-row price-row-sub" data-testid="row-previous-order">
                    <span className="price-label-sub">Previous order</span>
                    <span className="price-value-sub">₹{previousSubtotal.toFixed(2)}</span>
                  </div>
                  <div className="price-row-separator" />
                </>
              )}
              {/* Item Total */}
              <div className="price-row">
                <span className="price-label">Item Total</span>
                {/* BUG-2026-11-26-001-P2: APS price=0 display */}
                <span className="price-value">
                  {hasCartAPS
                    ? (itemTotalDisplay > 0 ? `₹${itemTotalDisplay.toFixed(2)} + APS` : 'APS')
                    : `₹${itemTotal.toFixed(2)}`}
                </span>
              </div>

              {/* Service Charge (SERVICE_CHARGE_MAPPING CR) */}
              {serviceCharge > 0 && (
                <div className="price-row price-row-sub" data-testid="row-service-charge">
                  <span className="price-label-sub">Service Charge (Optional)</span>
                  <span className="price-value-sub">₹{serviceCharge.toFixed(2)}</span>
                </div>
              )}

              {/* Coupon Code - inline */}
              {/* CR-2026-10-09-002: wired to CRM POST /scan/coupons/validate */}
              {showCoupon && (
                appliedCouponCode ? (
                  <div className="price-row price-row-input price-row-discount" data-testid="coupon-applied-row">
                    <div className="price-input-group">
                      <span className="price-input-icon">🏷️</span>
                      <span style={{ display: 'flex', flexDirection: 'column' }}>
                        <span className="price-loyalty-text price-loyalty-applied" data-testid="coupon-applied-label">
                          {appliedCouponCode} — ₹{couponDiscount.toFixed(0)} off
                        </span>
                        {autoAppliedCode.current === appliedCouponCode && ( // CR-2026-10-12-002: silent auto-apply cue
                          <span className="cdl-applied-cue" data-testid="coupon-auto-applied-cue">Best offer applied</span>
                        )}
                      </span>
                    </div>
                    <button
                      className="price-inline-btn price-inline-btn-remove"
                      data-testid="coupon-remove-button"
                      onClick={handleRemoveCoupon}
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <div className="price-row price-row-input" style={{ flexDirection: 'column', gap: 4 }}>
                    {/* CR-2026-10-11-009: coupon discovery list — shown above code entry */}
                    {(couponList.length > 0 || couponListLoading) && (
                      <CouponDiscoveryList
                        coupons={couponList}
                        loading={couponListLoading}
                        onTap={handleTapCoupon}
                        isAuthenticated={isAuthenticated}
                        recommendedCode={recommendedCode}
                      />
                    )}
                    <div style={{ display: 'flex', width: '100%', gap: 8, alignItems: 'center' }}>
                      <div className="price-input-group" style={{ flex: 1 }}>
                        <span className="price-input-icon">🏷️</span>
                        <input
                          type="text"
                          className="price-inline-input"
                          value={couponCode}
                          onChange={(e) => { setCouponCode(e.target.value); setCouponError(''); }}
                          placeholder="Enter coupon code"
                          data-testid="coupon-input"
                          disabled={couponLoading || isEditMode}
                        />
                      </div>
                      <button
                        className="price-inline-btn"
                        data-testid="apply-coupon-btn"
                        onClick={() => handleApplyCoupon()}
                        disabled={couponLoading || !couponCode.trim() || isEditMode}
                        style={(couponLoading || !couponCode.trim() || isEditMode)
                          ? { background: '#F3F4F6', color: '#9CA3AF' } : {}} // CR-2026-10-11-008: removed !isAuthenticated guard
                      >
                        {couponLoading ? '...' : 'Apply'}
                      </button>
                    </div>
                    {couponError && (
                      <span style={{ fontSize: '11px', color: '#EF4444', paddingLeft: 18 }} data-testid="coupon-error-text">
                        {couponError}
                      </span>
                    )}
                  </div>
                )
              )}

              {/* Loyalty Points - inline */}
              {/* CR-2026-10-09-003: display driven by CRM max-redeemable response */}
              {showLoyalty && (
                (() => {
                  // Applied state — unchanged
                  if (isUsingPoints && pointsToRedeem > 0) {
                    return (
                      <div className="price-row price-row-input price-row-discount" data-testid="loyalty-points-applied-row">
                        <div className="price-input-group">
                          <span className="price-input-icon">🎁</span>
                          <span className="price-loyalty-text price-loyalty-applied" data-testid="loyalty-points-applied-label">
                            Using {pointsToRedeem} points (-₹{pointsDiscount.toFixed(0)})
                          </span>
                        </div>
                        <button
                          className="price-inline-btn price-inline-btn-remove"
                          data-testid="loyalty-points-remove-button"
                          onClick={handleRemovePoints}
                        >
                          Remove
                        </button>
                      </div>
                    );
                  }

                  // Loading skeleton — while CRM call in-flight
                  if (maxRedeemableLoading) {
                    return (
                      <div className="price-row price-row-input" data-testid="loyalty-points-loading-skeleton">
                        <div className="price-input-group" style={{ flex: 1 }}>
                          <div style={{ width: 16, height: 16, borderRadius: '50%', background: '#E5E7EB', marginRight: 8 }} />
                          <div style={{ height: 13, width: 140, borderRadius: 6, background: '#E5E7EB' }} />
                        </div>
                        <div style={{ height: 24, width: 44, borderRadius: 9999, background: '#E5E7EB' }} />
                      </div>
                    );
                  }

                  // Below minimum
                  const isBelowMin = maxRedeemable && !maxRedeemable.ok && maxRedeemable.code === 'BELOW_MIN_REDEMPTION';
                  if (isBelowMin) {
                    return (
                      <div className="price-row price-row-input" data-testid="loyalty-points-disabled-row">
                        <div className="price-input-group" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                            <span className="price-input-icon" style={{ opacity: 0.4 }}>🎁</span>
                            <span className="price-loyalty-text" style={{ color: '#9CA3AF' }} data-testid="loyalty-points-disabled-label">
                              Points redemption
                            </span>
                          </div>
                          <span style={{ fontSize: '10.5px', color: '#D97706', paddingLeft: 18 }} data-testid="loyalty-points-below-min-subtext">
                            {(maxRedeemable.min_redemption_points - (maxRedeemable.available_points || 0)) > 0
                              ? `Earn ${maxRedeemable.min_redemption_points - (maxRedeemable.available_points || 0)} more points to redeem` // BUG-2026-10-12-003: unit is points, not ₹; "Earn" — cart changes don't move it
                              : 'Not enough points to redeem'}
                          </span>
                        </div>
                        <button className="price-inline-btn" data-testid="loyalty-points-disabled-button" disabled style={{ background: '#F3F4F6', color: '#9CA3AF' }}>
                          Use
                        </button>
                      </div>
                    );
                  }

                  // Normal redeemable state
                  const canRedeem = maxRedeemable?.ok;
                  return (
                    <div className="price-row price-row-input" data-testid="loyalty-points-inline-row">
                      <div className="price-input-group" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                          <span className="price-input-icon">🎁</span>
                          <span className="price-loyalty-text" data-testid="loyalty-points-label">
                            {canRedeem
                              ? `Use up to ${maxRedeemable.max_points_redeemable} pts (₹${maxRedeemable.max_discount_value.toFixed(0)} off)`
                              : 'Points redemption unavailable'}
                          </span>
                        </div>
                        {canRedeem && maxRedeemable.available_points > 0 && (
                          <span style={{ fontSize: '10.5px', color: '#888', paddingLeft: 18 }} data-testid="loyalty-points-balance-subtext">
                            {maxRedeemable.available_points.toLocaleString()} pts available
                          </span>
                        )}
                      </div>
                      <button
                        className="price-inline-btn"
                        data-testid="loyalty-points-use-button"
                        disabled={!canRedeem}
                        onClick={handleUsePoints}
                        style={!canRedeem ? { background: '#F3F4F6', color: '#9CA3AF' } : {}}
                      >
                        Use
                      </button>
                    </div>
                  );
                })()
              )}

              {/* Delivery Address (Phase 3) */}
              {deliveryAddress && scannedOrderType === 'delivery' && (
                <div className="price-row delivery-address-summary" data-testid="delivery-address-summary">
                  <div className="delivery-summary-label">
                    <span className="price-label">Delivery to:</span>
                    <span className="delivery-summary-text">
                      {[deliveryAddress.house, deliveryAddress.address, deliveryAddress.city].filter(Boolean).join(', ')}
                    </span>
                    {deliveryAddress.contact_person_name && (
                      <span className="delivery-summary-contact">
                        {deliveryAddress.contact_person_name} • {deliveryAddress.contact_person_number}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Delivery Charge */}
              {scannedOrderType === 'delivery' && (
                <div className="price-row price-row-sub">
                  <span className="price-label-sub">Delivery Charge</span>
                  <span className="price-value-sub">{deliveryCharge > 0 ? `₹${deliveryCharge.toFixed(2)}` : 'Free'}</span>
                </div>
              )}

              {/* CR-2026-02-XX-002 Q3-B: Takeaway Charges — packaging/handling fee from POS restaurant.takeaway_charges */}
              {scannedOrderType === 'takeaway' && takeawaySurcharge > 0 && (
                <div className="price-row price-row-sub">
                  <span className="price-label-sub">Takeaway Charges</span>
                  <span className="price-value-sub">₹{takeawaySurcharge.toFixed(2)}</span>
                </div>
              )}

              {/* Subtotal (before taxes) */}
              <div className="price-row price-row-subtotal">
                <span className="price-label">Subtotal</span>
                {/* BUG-2026-11-26-001-P2: APS price=0 display */}
                <span className="price-value">
                  {hasCartAPS
                    ? (finalSubtotalDisplay > 0 ? `₹${finalSubtotalDisplay.toFixed(2)} + APS` : 'APS')
                    : `₹${finalSubtotal.toFixed(2)}`}
                </span>
              </div>

              {/* GST/VAT breakdown — Variant 2 (SERVICE_CHARGE_MAPPING CR): split item-tax and SC-tax rows, each with % suffix for compliance */}
              {/* BUG-2026-11-26-001-P2: D-1A — hide CGST/SGST rows when cgstDisplay===0 */}
              {itemCgstDisplay > 0 && (
                <>
                  <div className="price-row price-row-sub">
                    <span className="price-label-sub">CGST{gstRate ? ` ${(gstRate / 2).toFixed(gstRate % 2 === 0 ? 0 : 2)}%` : ''}</span>
                    <span className="price-value-sub">₹{itemCgstDisplay.toFixed(2)}</span>
                  </div>
                  <div className="price-row price-row-sub">
                    <span className="price-label-sub">SGST{gstRate ? ` ${(gstRate / 2).toFixed(gstRate % 2 === 0 ? 0 : 2)}%` : ''}</span>
                    <span className="price-value-sub">₹{itemSgstDisplay.toFixed(2)}</span>
                  </div>
                </>
              )}
              {/* BUG-2026-11-26-001-P2: D-1A — use display values; hide when 0 */}
              {finalVatDisplay > 0 && (
                <div className="price-row price-row-sub">
                  <span className="price-label-sub">VAT{vatRate ? ` ${vatRate}%` : ''}</span>
                  <span className="price-value-sub">₹{finalVatDisplay.toFixed(2)}</span>
                </div>
              )}
              {scCgstDisplay > 0 && (
                <>
                  <div className="price-row price-row-sub" data-testid="row-sc-cgst">
                    <span className="price-label-sub">CGST on SC{scGstRate ? ` ${(scGstRate / 2).toFixed(scGstRate % 2 === 0 ? 0 : 2)}%` : ''}</span>
                    <span className="price-value-sub">₹{scCgstDisplay.toFixed(2)}</span>
                  </div>
                  <div className="price-row price-row-sub" data-testid="row-sc-sgst">
                    <span className="price-label-sub">SGST on SC{scGstRate ? ` ${(scGstRate / 2).toFixed(scGstRate % 2 === 0 ? 0 : 2)}%` : ''}</span>
                    <span className="price-value-sub">₹{scSgstDisplay.toFixed(2)}</span>
                  </div>
                </>
              )}
              {deliveryCgst > 0 && (
                <>
                  <div className="price-row price-row-sub" data-testid="row-delivery-cgst">
                    <span className="price-label-sub">CGST on Delivery{deliveryGstRate ? ` ${(deliveryGstRate / 2).toFixed(deliveryGstRate % 2 === 0 ? 0 : 2)}%` : ''}</span>
                    <span className="price-value-sub">₹{deliveryCgst.toFixed(2)}</span>
                  </div>
                  <div className="price-row price-row-sub" data-testid="row-delivery-sgst">
                    <span className="price-label-sub">SGST on Delivery{deliveryGstRate ? ` ${(deliveryGstRate / 2).toFixed(deliveryGstRate % 2 === 0 ? 0 : 2)}%` : ''}</span>
                    <span className="price-value-sub">₹{deliverySgst.toFixed(2)}</span>
                  </div>
                </>
              )}

              {/* Total */}
              <div className="price-row price-row-total">
                <span className="price-label-total">Grand Total</span>
                <span className="price-value-total">
                  {/* BUG-2026-11-26-001-P2: APS price=0 display */}
                  {hasCartAPS
                    ? (roundedTotalDisplay > 0 ? `₹${roundedTotalDisplay.toFixed(2)} + APS` : 'APS')
                    : `₹${roundedTotal.toFixed(2)}`}
                  {!hasCartAPS && hasRoundingDiff && (
                    <span style={{ fontSize: '0.8em', opacity: 0.7, marginLeft: '4px' }}>(₹{totalToPay.toFixed(2)})</span>
                  )}
                </span>
              </div>
            </div>
          </div>
          )}

          {/* Loyalty Rewards — CA-008 Phase 1: extracted to component */}
          <LoyaltyRewardsSection
            configShowLoyaltyPoints={configShowLoyaltyPoints}
            restaurant={restaurant}
            isAuthenticated={isAuthenticated}
            user={user}
            lookedUpCustomer={lookedUpCustomer}
            loyaltySettings={loyaltySettings}
            totalToPay={totalToPay}
            projectedPointsEarned={maxRedeemable?.projected_points_earned ?? null}
            earnBasePreview={maxRedeemable?.earn_base_preview ?? null} // CR-2026-10-12-003
          />
        </div>

        {/* Fixed Footer with Payment Selector + Button (FEAT-001) */}
        <div className="review-order-footer">
          {/* Payment Method Selector */}
          {showPaymentSelector && !isEditMode && (
            <PaymentMethodSelector
              showOnline={onlinePaymentEnabled}
              showCod={codEnabled}
              selected={paymentMethod}
              onSelect={setPaymentMethod}
              onlineLabel={payOnlineLabel}
              codLabel={payAtCounterLabel}
              disabled={isPlacingOrder}
            />
          )}
          
          {/* CR-2026-12-19-001 B5: delivery eligibility banner */}
          {scannedOrderType === 'delivery' && deliveryCheck.status !== 'ok' && deliveryCheck.status !== 'idle' && (
            <div className={`delivery-check-banner delivery-check-${deliveryCheck.status}`} data-testid="delivery-check-banner">
              {deliveryCheck.status === 'checking' && <span data-testid="delivery-check-checking">Checking delivery…</span>}
              {deliveryCheck.status === 'min_order' && (
                <span data-testid="delivery-check-min-order">
                  Minimum order ₹{deliveryCheck.requiredMin} for delivery to this address. Add ₹{deliveryCheck.shortfall.toFixed(2).replace(/\.00$/, '')} more.
                </span>
              )}
              {deliveryCheck.status === 'not_serviceable' && (
                <span data-testid="delivery-check-not-serviceable">Delivery isn't available to this address.</span>
              )}
              {deliveryCheck.status === 'no_address' && (
                <button type="button" className="delivery-check-link" onClick={() => navigate(`/${restaurantId}/delivery-address`)} data-testid="delivery-check-select-address-btn">
                  Select a delivery address
                </button>
              )}
              {deliveryCheck.status === 'error' && (
                <>
                  <span data-testid="delivery-check-error">Couldn't confirm delivery. Please retry.</span>
                  <button type="button" className="delivery-check-link" onClick={runDeliveryCheck} data-testid="delivery-check-retry-btn">
                    Retry
                  </button>
                </>
              )}
            </div>
          )}

          {/* Place Order Button */}
          <button
            className="review-order-place-btn"
            onClick={handlePlaceOrder}
            disabled={totalItems === 0 || isPlacingOrder || isLoadingToken || deliveryBlocked}
            data-testid="place-order-btn"
          >
            {scannedOrderType === 'delivery' && deliveryCheck.status === 'checking' && !isPlacingOrder
              ? 'Checking delivery…' // CR-2026-12-19-001 B6
              : isPlacingOrder 
              ? (isEditMode ? 'Updating Order...' : 'Placing Order...') 
              : (isEditMode 
                  ? 'Update Order'  // BUG-2026-11-27-001: no price on Update Order button (APS unconfirmed)
                  : (roundedTotal <= 0
                      ? 'Place Order'
                      : (() => {
                          // BUG-2026-11-26-001-P2: APS price=0 display
                          if (paymentMethod === 'online' && hasRazorpayKey) {
                            return hasCartAPS
                              ? (roundedTotalDisplay > 0
                                  ? `Pay & Proceed ₹${roundedTotalDisplay.toFixed(2)} + APS`
                                  : 'Pay & Proceed (APS)')
                              : `Pay & Proceed ₹${roundedTotal.toFixed(2)}`;
                          }
                          return hasCartAPS
                            ? (roundedTotalDisplay > 0
                                ? `Place Order ₹${roundedTotalDisplay.toFixed(2)} + APS`
                                : 'Place Order (APS)')
                            : `Place Order ₹${roundedTotal.toFixed(2)}`;
                        })()
                    )
                )
            }
          </button>
        </div>
      </div>
      <NotificationPopup page="review" />
      <NonQrBlockModal
        open={showNonQrBlockModal}
        onRescan={() => {
          setShowNonQrBlockModal(false);
          navigate(`/${restaurantId}`);
        }}
      />
    </div>
  );
};

export default ReviewOrder;
