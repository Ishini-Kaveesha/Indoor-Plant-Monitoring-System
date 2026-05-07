import React, { useState, useEffect } from 'react';
import { Thermometer, Droplets, Sun, Wind, TrendingUp, TrendingDown, Minus, AlertTriangle, Home, BarChart2, Settings, Download, Wifi, WifiOff, Moon, Sun as SunIcon, CheckCircle, XCircle } from 'lucide-react';
import { PieChart, Pie, Cell, ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ScatterChart, Scatter, ZAxis } from 'recharts';
import './index.css';

const thresholds = {
  soil_moisture: { low: 26, high: 62, weight: 0.35 },
  light_intensity: { low: 0, high: 71.25, weight: 0.30 },
  temperature: { low: 29.1, high: 31.3, weight: 0.20 },
  humidity: { low: 77.78, high: 85.43, weight: 0.15 }
};

function App() {
  const [sensorData, setSensorData] = useState([
    {
      title: 'Temperature',
      value: '--',
      unit: '°C',
      key: 'temperature',
      icon: <Thermometer size={28} color="#ee5c08ff" />,
      trend: 'neutral',
      trendValue: '0°C'
    },
    {
      title: 'Soil Moisture',
      value: '--',
      unit: '%',
      key: 'soil_moisture',
      icon: <Droplets size={28} color="#059315ff" />,
      trend: 'neutral',
      trendValue: '0%'
    },
    {
      title: 'Light Intensity',
      value: '--',
      unit: 'Lux',
      key: 'light_intensity',
      icon: <Sun size={28} color="#ebdf0aff" />,
      trend: 'neutral',
      trendValue: '0 Lux'
    },
    {
      title: 'Air Humidity',
      value: '--',
      unit: '%',
      key: 'humidity',
      icon: <Wind size={28} color="#0847d0ff" />,
      trend: 'neutral',
      trendValue: '0%'
    }
  ]);

  const [lastUpdated, setLastUpdated] = useState(null);
  const [satisfactionScore, setSatisfactionScore] = useState(0);
  const [wateringProbability, setWateringProbability] = useState(0);
  const [anomalyHistory, setAnomalyHistory] = useState([]);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [activeTab, setActiveTab] = useState('home');
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [isOnline, setIsOnline] = useState(true);
  const [enabledSensors, setEnabledSensors] = useState({
    temperature: true,
    soil_moisture: true,
    light_intensity: true,
    humidity: true
  });

  useEffect(() => {
    // Sync initial sensor config from backend
    fetch('http://localhost:5000/api/config/sensors')
      .then(res => res.json())
      .then(config => {
        if (config && !config.error) setEnabledSensors(config);
      })
      .catch(err => console.error("Error syncing sensor config:", err));
  }, []);

  const toggleSensor = async (key) => {
    const newState = { ...enabledSensors, [key]: !enabledSensors[key] };
    setEnabledSensors(newState);

    try {
      await fetch('http://localhost:5000/api/config/sensors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: newState[key] })
      });
    } catch (err) {
      console.error("Failed to sync sensor state to backend:", err);
    }
  };

  const calculateSatisfaction = (data) => {
    let totalScore = 0;
    let totalWeight = 0;

    for (const key in thresholds) {
      const { low, high, weight } = thresholds[key];
      const val = parseFloat(data[key]);
      if (isNaN(val)) continue;

      let s = 100;
      if (val < low) {
        // Penalty if below threshold
        s = Math.max(0, 100 * (1 - (low - val) / (low || 1)));
      } else if (val > high) {
        // Penalty if above threshold
        s = Math.max(0, 100 * (1 - (val - high) / (high || 1)));
      }

      totalScore += s * weight;
      totalWeight += weight;
    }

    return totalWeight > 0 ? (totalScore / totalWeight) : 0;
  };

  useEffect(() => {
    const fetchData = async () => {
      try {
        const response = await fetch('http://localhost:5000/api/data');
        const data = await response.json();

        if (data && !data.error) {
          setSensorData(prev => prev.map(item => ({
            ...item,
            value: data[item.key] !== undefined ? data[item.key] : '--'
          })));

          setSatisfactionScore(calculateSatisfaction(data));
          setWateringProbability(data.watering_probability ? data.watering_probability * 100 : 0);

          if (data.received_at) {
            const dateObj = new Date(data.received_at);
            setLastUpdated(dateObj.toLocaleString([], {
              year: 'numeric',
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit'
            }));
          }
        }

        // Fetch anomaly history with optional filters
        let anomalyUrl = 'http://localhost:5000/api/anomalies';
        const params = new URLSearchParams();
        if (startDate) params.append('start_date', new Date(startDate).toISOString());
        if (endDate) params.append('end_date', new Date(endDate).toISOString());

        if (params.toString()) {
          anomalyUrl += `?${params.toString()}`;
        }

        const anomalyResponse = await fetch(anomalyUrl);
        const anomalyData = await anomalyResponse.json();
        if (Array.isArray(anomalyData)) {
          setAnomalyHistory(anomalyData.map(r => ({
            ...r,
            // Only show the dot at the top (100) when there is an anomaly, 
            // otherwise set to null so no dot is rendered at 0
            is_anomaly: r.is_anomaly === 1 ? 100 : null,
            time: new Date(r.received_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          })));
        }
      } catch (error) {
        console.error("Error fetching data:", error);
      }
    };

    fetchData();
    const interval = setInterval(fetchData, 5000);

    return () => clearInterval(interval);
  }, [startDate, endDate]);

  const getRecommendations = () => {
    const recs = [];
    sensorData.forEach(sensor => {
      const threshold = thresholds[sensor.key];
      if (!threshold) return;
      const val = parseFloat(sensor.value);
      if (isNaN(val)) return;

      if (sensor.key === 'soil_moisture' && val < threshold.low) {
        recs.push({ text: 'Water needed soon', icon: <Droplets size={16} />, color: '#0ea5e9' });
      }
      if (sensor.key === 'light_intensity') {
        if (val < 20) recs.push({ text: 'Move to sunnier spot', icon: <Sun size={16} />, color: '#f59e0b' });
        if (val > 80) recs.push({ text: 'Too much direct light', icon: <Sun size={16} />, color: '#ef4444' });
      }
      if (sensor.key === 'temperature') {
        if (val > threshold.high) recs.push({ text: 'Environment too hot', icon: <Thermometer size={16} />, color: '#ef4444' });
        if (val < threshold.low) recs.push({ text: 'Environment too cold', icon: <Thermometer size={16} />, color: '#3b82f6' });
      }
      if (sensor.key === 'humidity' && val < threshold.low) {
        recs.push({ text: 'Air is too dry', icon: <Wind size={16} />, color: '#a855f7' });
      }
    });
    return recs;
  };

  const recommendations = getRecommendations();

  const calculateCorrelation = (data, key1, key2) => {
    if (data.length < 2) return 0;
    const n = data.length;
    const vals1 = data.map(d => d[key1] || 0);
    const vals2 = data.map(d => d[key2] || 0);

    const sum1 = vals1.reduce((a, b) => a + b, 0);
    const sum2 = vals2.reduce((a, b) => a + b, 0);
    const sum1Sq = vals1.reduce((a, b) => a + b * b, 0);
    const sum2Sq = vals2.reduce((a, b) => a + b * b, 0);
    const pSum = vals1.reduce((a, v, i) => a + v * vals2[i], 0);

    const num = pSum - (sum1 * sum2 / n);
    const den = Math.sqrt((sum1Sq - (sum1 * sum1 / n)) * (sum2Sq - (sum2 * sum2 / n)));

    return den === 0 ? 0 : num / den;
  };

  const calculateAllRegressions = (data, keys) => {
    if (data.length < 2) return data;
    let result = data.map(d => ({ ...d }));
    keys.forEach(key => {
      const n = data.length;
      const x = data.map((_, i) => i);
      const y = data.map(d => d[key] || 0);

      const sumX = x.reduce((a, b) => a + b, 0);
      const sumY = y.reduce((a, b) => a + b, 0);
      const sumXY = x.reduce((a, v, i) => a + v * y[i], 0);
      const sumXX = x.reduce((a, b) => a + b * b, 0);

      const slope = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX);
      const intercept = (sumY - slope * sumX) / n;

      result.forEach((d, i) => {
        d[`${key}_regression`] = slope * i + intercept;
      });
    });
    return result;
  };

  const generateReport = () => {
    let reportText = `PLANT MONITORING SYSTEM - STATUS REPORT\n`;
    reportText += `Generated: ${new Date().toLocaleString()}\n`;
    reportText += `==========================================\n\n`;

    reportText += `1. CURRENT SENSOR READINGS\n`;
    reportText += `--------------------------\n`;
    sensorData.forEach(s => {
      reportText += `${s.title.padEnd(20)}: ${s.value} ${s.unit}\n`;
    });
    reportText += `\n`;

    reportText += `2. ENVIRONMENT HEALTH\n`;
    reportText += `---------------------\n`;
    reportText += `Satisfaction Score  : ${Math.round(satisfactionScore)}%\n`;
    reportText += `Critical Anomalies  : ${anomalyHistory.filter(a => a.is_anomaly === 100).length} detected\n`;
    reportText += `\n`;

    reportText += `3. ACTIONABLE INSIGHTS\n`;
    reportText += `----------------------\n`;
    if (recommendations.length > 0) {
      recommendations.forEach(r => {
        reportText += `• ${r.text}\n`;
      });
    } else {
      reportText += `✨ Environment is currently perfect.\n`;
    }

    reportText += `\n==========================================\n`;
    reportText += `End of Report\n`;

    const blob = new Blob([reportText], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `plant-status-report-${new Date().toISOString().split('T')[0]}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const getCorrelationInsights = () => {
    const insights = [];
    const tempHum = calculateCorrelation(anomalyHistory, 'temperature', 'humidity');
    const lightTemp = calculateCorrelation(anomalyHistory, 'light_intensity', 'temperature');
    const humSoil = calculateCorrelation(anomalyHistory, 'humidity', 'soil_moisture');

    if (Math.abs(tempHum) > 0.3) {
      insights.push(tempHum < 0
        ? "🌡️ As temperature rises, humidity drops, creating a drier environment."
        : "🌫️ Temperature and humidity are rising together, creating a tropical feel.");
    }
    if (Math.abs(lightTemp) > 0.3) {
      insights.push("☀️ Bright sunlight is directly contributing to higher temperatures.");
    }
    if (Math.abs(humSoil) > 0.2) {
      insights.push("💧 High humidity is helping the soil retain moisture longer.");
    }
    if (insights.length < 3) {
      insights.push("📈 The environment is currently stable with no extreme correlations.");
    }
    return insights.slice(0, 4);
  };
  const gaugeData = [
    { value: satisfactionScore },
    { value: 100 - satisfactionScore }
  ];

  const getScoreColor = (score) => {
    if (score > 80) return '#4eaf08ff'; // Green
    if (score > 50) return '#f5ed0bff'; // Orange
    return '#f72f2fff'; // Red
  };

  return (
    <div className={`app-layout ${isDarkMode ? 'dark-theme' : 'light-theme'}`}>
      <aside className="sidebar glass-panel">
        <div className="sidebar-logo">
          <div className="logo-circle">🪴</div>
        </div>
        <nav className="sidebar-nav">
          <button className={`nav-item ${activeTab === 'home' ? 'active' : ''}`} onClick={() => setActiveTab('home')} title="Home">
            <Home size={24} />
          </button>
          <button className={`nav-item ${activeTab === 'analytics' ? 'active' : ''}`} onClick={() => setActiveTab('analytics')} title="Analytics">
            <BarChart2 size={24} />
          </button>
          <button className={`nav-item ${activeTab === 'settings' ? 'active' : ''}`} onClick={() => setActiveTab('settings')}>
            <Settings size={24} />
          </button>
        </nav>
        <div className="sidebar-footer">
          <div className={`status-pill ${isOnline ? 'online' : 'offline'}`} title={isOnline ? 'Connected' : 'Offline'}>
            {isOnline ? <Wifi size={20} /> : <WifiOff size={20} />}
          </div>
        </div>
      </aside>

      <main className="main-content">
        {activeTab === 'home' && (
          <div className="view-container">
            <header className="title-container">
              <h1 className="main-title">FloraOS</h1>
            </header>

            <div style={{ textAlign: 'center', marginBottom: '1rem', fontSize: '1.1rem', color: 'var(--text-secondary)' }}>
              {lastUpdated ? `sensor readings at ${lastUpdated}` : 'Waiting for sensor readings...'}
            </div>

            <div className="cards-container" style={{ marginBottom: '0.5rem' }}>
              {sensorData.map((data, index) => (
                <div key={index} className="glass-panel sensor-card" style={{ opacity: enabledSensors[data.key] ? 1 : 0.5 }}>
                  <div className="card-header">
                    <span className="card-title">{data.title}</span>
                    <div className="card-icon-wrapper">
                      {data.icon}
                    </div>
                  </div>
                  <div className="card-body">
                    <div className="card-value-container">
                      <span className="card-value">{enabledSensors[data.key] ? data.value : '--'}</span>
                      <span className="card-unit">{data.unit}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="dashboard-grid">
              <div style={{ gridColumn: 'span 2' }}>
                {/* Watering Probability Card */}
                <div className="glass-panel" style={{
                  padding: '1.25rem 2rem',
                  marginBottom: '1.5rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  background: 'linear-gradient(135deg, rgba(14, 165, 233, 0.05) 0%, var(--glass-bg) 100%)',
                  borderLeft: '4px solid #0ea5e9',
                  animation: 'fadeInUp 0.6s ease-out both'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '1.5rem' }}>
                    <div className="card-icon-wrapper" style={{ background: 'rgba(14, 165, 233, 0.1)', color: '#0ea5e9', width: '50px', height: '50px' }}>
                      <Droplets size={28} />
                    </div>
                    <div>
                      <h3 style={{ fontSize: '1.2rem', color: 'var(--text-primary)', margin: 0 }}>Watering Probability (Next 1 Hour)</h3>
                      <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', margin: '4px 0 0' }}>AI Random Forest Prediction</p>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '2rem' }}>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: '2.5rem', fontWeight: '800', color: wateringProbability > 50 ? '#ef4444' : '#10b981', lineHeight: '1' }}>
                        {Math.round(wateringProbability)}%
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '4px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                        {wateringProbability > 50 ? 'Watering Likely' : 'Environment Stable'}
                      </div>
                    </div>
                    <div style={{ height: '40px', width: '1px', background: 'rgba(255,255,255,0.1)' }}></div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <div style={{ width: '100px', height: '6px', background: 'rgba(255,255,255,0.05)', borderRadius: '3px', overflow: 'hidden' }}>
                        <div style={{ width: `${wateringProbability}%`, height: '100%', background: wateringProbability > 50 ? '#ef4444' : '#10b981', transition: 'width 1s ease-out' }}></div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Satisfaction Gauge */}
              <div className="glass-panel gauge-section">
                <h2 style={{ marginBottom: '1rem', fontSize: '1.5rem', color: 'var(--text-primary)' }}>Environment Satisfaction Score</h2>
                <div style={{ width: '100%', height: '250px', position: 'relative' }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={gaugeData}
                        cx="50%"
                        cy="100%"
                        startAngle={180}
                        endAngle={0}
                        innerRadius={80}
                        outerRadius={120}
                        paddingAngle={0}
                        dataKey="value"
                        stroke="none"
                      >
                        <Cell fill={getScoreColor(satisfactionScore)} />
                        <Cell fill="rgba(255,255,255,0.05)" />
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                  <div style={{
                    position: 'absolute',
                    bottom: '20px',
                    left: '50%',
                    transform: 'translateX(-50%)',
                    textAlign: 'center'
                  }}>
                    <span style={{ fontSize: '3rem', fontWeight: '800', color: getScoreColor(satisfactionScore) }}>
                      {Math.round(satisfactionScore)}%
                    </span>
                  </div>
                </div>

                {/* Actionable Recommendations */}
                <div style={{ marginTop: '2rem', width: '100%', borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '1.5rem' }}>
                  <h3 style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '1rem', textTransform: 'uppercase', letterSpacing: '0.1em', textAlign: 'center' }}>
                    Actionable Insights
                  </h3>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    {recommendations.length > 0 ? recommendations.map((rec, i) => (
                      <div key={i} className="recommendation-item" style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '1rem',
                        padding: '0.75rem 1rem',
                        backgroundColor: 'rgba(255,255,255,0.03)',
                        borderRadius: '12px',
                        border: `1px solid ${rec.color}33`,
                        animation: 'fadeInLeft 0.5s ease-out both',
                        animationDelay: `${i * 0.1}s`
                      }}>
                        <div style={{ color: rec.color, display: 'flex', alignItems: 'center' }}>{rec.icon}</div>
                        <span style={{ fontSize: '0.9rem', color: 'var(--text-primary)', fontWeight: '500' }}>{rec.text}</span>
                      </div>
                    )) : (
                      <div style={{
                        textAlign: 'center',
                        padding: '1rem',
                        color: 'var(--primary-color)',
                        fontSize: '0.9rem',
                        fontWeight: '500',
                        backgroundColor: 'rgba(16, 185, 129, 0.05)',
                        borderRadius: '12px',
                        border: '1px solid rgba(16, 185, 129, 0.1)'
                      }}>
                        ✨ Environment is Perfect!
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Anomaly Chart */}
              <div className="glass-panel chart-section">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
                  <h2 style={{ fontSize: '1.2rem', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    Environment Conditions Trend with Anomaly Detection
                  </h2>
                  <div className="date-inputs" style={{ background: 'rgba(255,255,255,0.03)', padding: '0.5rem 1rem', borderRadius: '12px', border: '1px solid var(--glass-border)' }}>
                    <input type="datetime-local" className="filter-input" style={{ fontSize: '0.8rem', padding: '0.4rem' }} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                    <span className="date-separator">to</span>
                    <input type="datetime-local" className="filter-input" style={{ fontSize: '0.8rem', padding: '0.4rem' }} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                    <button className="reset-btn" style={{ fontSize: '0.75rem', padding: '0.4rem 0.8rem' }} onClick={() => { setStartDate(''); setEndDate(''); }}>Reset</button>
                  </div>
                </div>

                {anomalyHistory.length > 0 && anomalyHistory[anomalyHistory.length - 1].is_anomaly === 100 && (
                  <div className="anomaly-alert-banner">
                    <AlertTriangle size={18} />
                    Sensor Anomaly Detected at {anomalyHistory[anomalyHistory.length - 1].time}
                  </div>
                )}

                <div style={{ width: '100%', height: '300px' }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={anomalyHistory}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                      <XAxis dataKey="time" stroke="rgba(255,255,255,0.5)" tick={{ fontSize: 12 }} />
                      <YAxis stroke="rgba(255,255,255,0.5)" tick={{ fontSize: 12 }} />
                      <Tooltip contentStyle={{ backgroundColor: 'rgba(23, 23, 23, 0.9)', borderColor: 'rgba(255,255,255,0.1)', borderRadius: '8px' }} itemStyle={{ color: '#fff' }} />
                      <Legend />
                      <Line type="monotone" dataKey="is_anomaly" name="Anomaly Alert" stroke="#f50b0bff" strokeWidth={0} dot={{ r: 6, fill: '#f50b0bff', stroke: '#000', strokeWidth: 1 }} />
                      {enabledSensors.temperature && <Line type="monotone" dataKey="temperature" name="Temp (°C)" stroke="#ee5c08ff" strokeWidth={2} dot={false} />}
                      {enabledSensors.humidity && <Line type="monotone" dataKey="humidity" name="Hum (%)" stroke="#0847d0ff" strokeWidth={2} dot={false} />}
                      {enabledSensors.soil_moisture && <Line type="monotone" dataKey="soil_moisture" name="Soil (%)" stroke="#059315ff" strokeWidth={2} dot={false} />}
                      {enabledSensors.light_intensity && <Line type="monotone" dataKey="light_intensity" name="Light (%)" stroke="#ebdf0aff" strokeWidth={2} dot={false} />}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'analytics' && (
          <div className="view-container">
            <h2 className="view-title">Environmental Analytics</h2>

            <div className="analytics-layout" style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
              {/* Regression Chart on Top */}
              <div className="glass-panel" style={{ padding: '2rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
                  <h3 className="panel-title" style={{ margin: 0 }}>Environmental Conditions Regression Analysis</h3>
                  <div className="date-inputs" style={{ background: 'rgba(255,255,255,0.03)', padding: '0.5rem 1rem', borderRadius: '12px', border: '1px solid var(--glass-border)' }}>
                    <input type="datetime-local" className="filter-input" style={{ fontSize: '0.8rem', padding: '0.4rem' }} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                    <span className="date-separator">to</span>
                    <input type="datetime-local" className="filter-input" style={{ fontSize: '0.8rem', padding: '0.4rem' }} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                    <button className="reset-btn" style={{ fontSize: '0.75rem', padding: '0.4rem 0.8rem' }} onClick={() => { setStartDate(''); setEndDate(''); }}>Reset</button>
                  </div>
                </div>
                <div style={{ width: '100%', height: '400px' }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={calculateAllRegressions(anomalyHistory, ['temperature', 'humidity', 'soil_moisture', 'light_intensity'])}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                      <XAxis dataKey="time" hide />
                      <YAxis stroke="rgba(255,255,255,0.5)" />
                      <Tooltip contentStyle={{ backgroundColor: 'rgba(23, 23, 23, 0.9)', border: '1px solid var(--glass-border)', borderRadius: '8px' }} />
                      {/* Actual Lines */}
                      {enabledSensors.temperature && <Line type="monotone" dataKey="temperature" name="Temp" stroke="#ee5c08ff" strokeWidth={1} dot={false} />}
                      {enabledSensors.humidity && <Line type="monotone" dataKey="humidity" name="Hum" stroke="#0847d0ff" strokeWidth={1} dot={false} />}
                      {enabledSensors.soil_moisture && <Line type="monotone" dataKey="soil_moisture" name="Soil" stroke="#059315ff" strokeWidth={1} dot={false} />}
                      {enabledSensors.light_intensity && <Line type="monotone" dataKey="light_intensity" name="Light" stroke="#ebdf0aff" strokeWidth={1} dot={false} />}

                      {/* Regression Lines */}
                      {enabledSensors.temperature && <Line type="monotone" dataKey="temperature_regression" name="Temp Trend" stroke="#ee5c08ff" strokeWidth={2} strokeDasharray="5 5" dot={false} />}
                      {enabledSensors.humidity && <Line type="monotone" dataKey="humidity_regression" name="Hum Trend" stroke="#0847d0ff" strokeWidth={2} strokeDasharray="5 5" dot={false} />}
                      {enabledSensors.soil_moisture && <Line type="monotone" dataKey="soil_moisture_regression" name="Soil Trend" stroke="#059315ff" strokeWidth={2} strokeDasharray="5 5" dot={false} />}
                      {enabledSensors.light_intensity && <Line type="monotone" dataKey="light_intensity_regression" name="Light Trend" stroke="#ebdf0aff" strokeWidth={2} strokeDasharray="5 5" dot={false} />}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Heatmap and Insights Below */}
              <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '2rem' }}>
                <div className="glass-panel" style={{ padding: '2rem' }}>
                  <h3 className="panel-title" style={{ textAlign: 'center', fontSize: '1.2rem', marginBottom: '2rem' }}>Correlation Matrix Heatmap</h3>
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'center', gap: '1rem' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-around', height: '350px', paddingRight: '0.5rem' }}>
                      {['soil_moisture', 'light_intensity', 'temperature', 'humidity'].filter(k => enabledSensors[k]).map(label => (
                        <span key={label} style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', transform: 'rotate(-90deg)', whiteSpace: 'nowrap', width: '20px', textAlign: 'center' }}>
                          {label.replace('_', ' ')}
                        </span>
                      ))}
                    </div>

                    <div style={{ flex: 1, maxWidth: '400px' }}>
                      <div className="heatmap-container" style={{ gap: '2px', backgroundColor: 'rgba(255,255,255,0.05)', padding: '2px' }}>
                        {['soil_moisture', 'light_intensity', 'temperature', 'humidity'].filter(k => enabledSensors[k]).map((key1) => (
                          <div key={key1} className="heatmap-row" style={{ gap: '2px' }}>
                            {['soil_moisture', 'light_intensity', 'temperature', 'humidity'].filter(k => enabledSensors[k]).map((key2) => {
                              const corr = calculateCorrelation(anomalyHistory, key1, key2);
                              const getHeatColor = (v) => {
                                if (v >= 0) return `rgba(185, 28, 28, ${v})`;
                                return `rgba(59, 130, 246, ${Math.abs(v)})`;
                              };
                              return (
                                <div key={key2} className="heatmap-cell" style={{ backgroundColor: getHeatColor(corr), height: '80px', fontSize: '0.8rem' }}>
                                  {corr.toFixed(2)}
                                </div>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-around', marginTop: '1rem' }}>
                        {['soil_moisture', 'light_intensity', 'temperature', 'humidity'].filter(k => enabledSensors[k]).map(label => (
                          <span key={label} style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>{label.split('_')[0]}</span>
                        ))}
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', height: '350px', width: '30px' }}>
                      <div style={{ flex: 1, width: '15px', background: 'linear-gradient(to top, #3b82f6, #f8fafc, #b91c1c)', borderRadius: '4px' }}></div>
                      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: '100%', marginLeft: '4px', fontSize: '0.6rem', color: 'var(--text-secondary)' }}>
                        <span>1.0</span><span>0.0</span><span>-1.0</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="glass-panel" style={{ padding: '2rem' }}>
                  <h3 className="panel-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <BarChart2 size={20} color="var(--primary-color)" /> Insightful Interpretations
                  </h3>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', marginTop: '1.5rem' }}>
                    {getCorrelationInsights().map((insight, i) => (
                      <div key={i} className="recommendation-item" style={{
                        padding: '1rem',
                        backgroundColor: 'rgba(255,255,255,0.03)',
                        borderRadius: '12px',
                        borderLeft: '4px solid var(--primary-color)',
                        animation: 'fadeInLeft 0.5s ease-out both',
                        animationDelay: `${i * 0.1}s`
                      }}>
                        <p style={{ fontSize: '0.95rem', lineHeight: '1.5', color: 'var(--text-primary)' }}>{insight}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'settings' && (
          <div className="view-container">
            <h2 className="view-title">System Settings</h2>

            <div className="settings-grid">
              <div className="glass-panel setting-card">
                <div className="setting-header">
                  <Moon size={20} />
                  <h3>Theme & Appearance</h3>
                </div>
                <div className="setting-body">
                  <div className="toggle-row">
                    <span>Dark Mode</span>
                    <button className={`toggle-btn ${isDarkMode ? 'on' : 'off'}`} onClick={() => setIsDarkMode(!isDarkMode)}>
                      <div className="toggle-circle"></div>
                    </button>
                  </div>
                </div>
              </div>

              <div className="glass-panel setting-card">
                <div className="setting-header">
                  <Download size={20} />
                  <h3>Data & Reports</h3>
                </div>
                <div className="setting-body">
                  <button className="action-btn" onClick={generateReport}>
                    <Download size={16} /> Generate Status Summary (.txt)
                  </button>
                </div>
              </div>

              <div className="glass-panel setting-card">
                <div className="setting-header">
                  <Thermometer size={20} />
                  <h3>Sensor Management</h3>
                </div>
                <div className="setting-body">
                  {Object.keys(enabledSensors).map(key => (
                    <div key={key} className="toggle-row">
                      <span style={{ textTransform: 'capitalize' }}>{key.replace('_', ' ')}</span>
                      <button
                        className={`toggle-btn ${enabledSensors[key] ? 'on' : 'off'}`}
                        onClick={() => toggleSensor(key)}
                      >
                        <div className="toggle-circle"></div>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
