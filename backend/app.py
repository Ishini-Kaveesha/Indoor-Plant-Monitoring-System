import paho.mqtt.client as mqtt
from pymongo import MongoClient
import json
import time
import logging
from datetime import datetime
from flask import Flask, jsonify, request
from flask_cors import CORS
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import StandardScaler
import joblib
import os

# -------- LOGGING SETUP --------
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s [%(levelname)s] %(message)s',
    handlers=[
        logging.FileHandler("plant_data.log", encoding='utf-8'),   # saves log to file with utf-8
        logging.StreamHandler()                   # also prints to terminal
    ]
)
log = logging.getLogger(__name__)

# -------- FLASK SETUP --------
app = Flask(__name__)
CORS(app)

# Global variables
latest_sensor_data = {}
readings_history = []  # Buffer for feature engineering (max 5)
enabled_sensors_config = {
    'temperature': True,
    'soil_moisture': True,
    'light_intensity': True,
    'humidity': True
}

@app.route('/api/data', methods=['GET'])
def get_data():
    return jsonify(latest_sensor_data)

@app.route('/api/config/sensors', methods=['POST', 'GET'])
def sensor_config():
    global enabled_sensors_config
    if request.method == 'POST':
        data = request.json
        if data:
            enabled_sensors_config.update(data)
            log.info(f"[CONFIG] Updated sensor config: {enabled_sensors_config}")
            return jsonify({"status": "success", "config": enabled_sensors_config})
        return jsonify({"status": "error"}), 400
    else:
        return jsonify(enabled_sensors_config)

@app.route('/api/anomalies', methods=['GET'])
def get_anomalies():
    global collection
    try:
        start_date = request.args.get('start_date')
        end_date = request.args.get('end_date')

        query = {}
        if start_date or end_date:
            query['received_at'] = {}
            if start_date:
                query['received_at']['$gte'] = start_date
            if end_date:
                query['received_at']['$lte'] = end_date

        if query:
            # If a specific range is requested, return all matching records (or a larger limit)
            cursor = collection.find(query).sort("received_at", -1).limit(500)
        else:
            # Default behavior: last 50 records
            cursor = collection.find().sort("received_at", -1).limit(50)

        records = list(cursor)
        for r in records:
            r['_id'] = str(r['_id'])
        return jsonify(records[::-1]) # return in chronological order
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# -------- CONFIGURATION --------
MONGO_URI       = "mongodb+srv://ishinikaveesha84_db_user:Test12345@indoorplants.hq7ccyz.mongodb.net/?appName=IndoorPlants"
DB_NAME         = "plantDB"
COLLECTION_NAME = "sensorData"

MQTT_BROKER     = "broker.hivemq.com"
MQTT_PORT       = 1883
MQTT_TOPICS     = [("IT4021/grp51/#", 0)]

# -------- ANOMALY DETECTION SETUP --------
MODEL_DIR = "models"
MODEL_PATH = os.path.join(MODEL_DIR, "anomaly_model.pkl")
WATERING_MODEL_PATH = os.path.join(MODEL_DIR, "plant_watering_model.pkl")
SCALER_PATH = os.path.join(MODEL_DIR, "scaler.pkl")

if not os.path.exists(MODEL_DIR):
    os.makedirs(MODEL_DIR)

anomaly_model = None
watering_model = None
scaler = None

def train_anomaly_model(collection_obj):
    global anomaly_model, scaler
    try:
        cursor = collection_obj.find().sort("received_at", -1).limit(1000)
        df = pd.DataFrame(list(cursor))
        
        if df.empty or len(df) < 10:
            log.warning("Not enough data to train anomaly model yet.")
            return

        features = ['soil_moisture', 'light_intensity', 'temperature', 'humidity']
        # Filter for rows that have all features
        df = df.dropna(subset=features)
        if len(df) < 10: return

        X = df[features]
        
        scaler = StandardScaler()
        X_scaled = scaler.fit_transform(X)
        
        anomaly_model = IsolationForest(contamination=0.05, random_state=42)
        anomaly_model.fit(X_scaled)
        
        joblib.dump(anomaly_model, MODEL_PATH)
        joblib.dump(scaler, SCALER_PATH)
        log.info("✅ Anomaly model and scaler trained and saved.")
        
    except Exception as e:
        log.error(f"Error training anomaly model: {e}")

def load_anomaly_model(collection_obj):
    global anomaly_model, scaler, watering_model
    try:
        if os.path.exists(MODEL_PATH) and os.path.exists(SCALER_PATH):
            anomaly_model = joblib.load(MODEL_PATH)
            scaler = joblib.load(SCALER_PATH)
            log.info("[OK] Anomaly model and scaler loaded.")
        else:
            train_anomaly_model(collection_obj)
            
        if os.path.exists(WATERING_MODEL_PATH):
            watering_model = joblib.load(WATERING_MODEL_PATH)
            log.info("[OK] Watering prediction model loaded.")
    except Exception as e:
        log.error(f"[ERROR] Loading models failed: {e}")

# -------- MONGODB CONNECTION --------
mongo_client = None

def connect_mongo():
    global mongo_client, latest_sensor_data
    while True:
        try:
            if mongo_client is not None:
                mongo_client.close()
                
            mongo_client = MongoClient(MONGO_URI, serverSelectionTimeoutMS=5000)
            mongo_client.server_info()  # test connection
            db = mongo_client[DB_NAME]
            collection = db[COLLECTION_NAME]
            log.info("[OK] Connected to MongoDB Atlas successfully!")
            
            # Pre-load latest data from DB so frontend doesn't have to wait
            latest_record = collection.find_one(sort=[("received_at", -1)])
            if latest_record:
                latest_record.pop('_id', None)
                latest_sensor_data = latest_record
                log.info("[INFO] Pre-loaded latest sensor data from database.")
            
            load_anomaly_model(collection)
                
            return collection
        except Exception as e:
            log.error(f"[ERROR] MongoDB connection failed: {e}")
            log.info("Retrying MongoDB connection in 5 seconds...")
            if mongo_client is not None:
                mongo_client.close()
            time.sleep(5)

collection = connect_mongo()

# -------- MQTT CALLBACKS --------
def on_connect(client, userdata, flags, rc):
    if rc == 0:
        log.info("[OK] Connected to MQTT Broker!")
        client.subscribe(MQTT_TOPICS)
        log.info(f"[INFO] Subscribed to topics: {[t[0] for t in MQTT_TOPICS]}")
    else:
        log.error(f"[ERROR] MQTT connection failed with code {rc}")

def on_disconnect(client, userdata, rc):
    if rc != 0:
        log.warning("[WARNING] Unexpected MQTT disconnect. Will auto-reconnect...")

def on_message(client, userdata, msg):
    global collection, latest_sensor_data, anomaly_model, scaler
    try:
        # Parse JSON payload
        payload = msg.payload.decode("utf-8")
        data = json.loads(payload)

        # Filter out disabled sensors
        for key, enabled in enabled_sensors_config.items():
            if not enabled and key in data:
                del data[key]

        # Add received_at field (PC time as backup)
        data["received_at"] = datetime.now().isoformat()
        data["mqtt_topic"]  = msg.topic
        
        # 1. Store in history for feature engineering
        readings_history.append(data.copy())
        if len(readings_history) > 10: readings_history.pop(0)

        # 2. Feature Engineering (9 Features expected by the model)
        # ['soil_moisture' 'light_intensity' 'temperature' 'humidity' 
        #  'moisture_diff_1' 'moisture_diff_3' 'temp_avg_3' 'humidity_avg_3' 'temp_x_humidity']
        
        curr_soil = data.get('soil_moisture', 0)
        curr_temp = data.get('temperature', 0)
        curr_hum = data.get('humidity', 0)
        curr_light = data.get('light_intensity', 0)
        
        # Calculate derived features
        m_diff_1 = curr_soil - readings_history[-2].get('soil_moisture', curr_soil) if len(readings_history) >= 2 else 0
        m_diff_3 = curr_soil - readings_history[-4].get('soil_moisture', curr_soil) if len(readings_history) >= 4 else 0
        
        # Averages
        last_3 = readings_history[-3:] if len(readings_history) >= 3 else readings_history
        t_avg_3 = sum(r.get('temperature', curr_temp) for r in last_3) / len(last_3)
        h_avg_3 = sum(r.get('humidity', curr_hum) for r in last_3) / len(last_3)
        
        # Interaction
        t_x_h = curr_temp * curr_hum

        feature_names = [
            'soil_moisture', 'light_intensity', 'temperature', 'humidity',
            'moisture_diff_1', 'moisture_diff_3', 'temp_avg_3', 'humidity_avg_3',
            'temp_x_humidity'
        ]
        feature_vals = [
            curr_soil, curr_light, curr_temp, curr_hum,
            m_diff_1, m_diff_3, t_avg_3, h_avg_3, t_x_h
        ]
        
        df_feat = pd.DataFrame([feature_vals], columns=feature_names)
        
        # Anomaly Detection (still uses 4 features via scaler)
        X_scaled = None
        if scaler:
            try:
                # Anomaly scaler only expects 4 features: ['soil_moisture', 'light_intensity', 'temperature', 'humidity']
                df_4 = df_feat[['soil_moisture', 'light_intensity', 'temperature', 'humidity']]
                X_scaled = scaler.transform(df_4)
            except Exception as e:
                log.error(f"Scaling error: {e}")

        if anomaly_model and X_scaled is not None:
            try:
                is_anomaly = anomaly_model.predict(X_scaled)[0]
                data["is_anomaly"] = int(is_anomaly == -1)
            except:
                data["is_anomaly"] = 0
        else:
            data["is_anomaly"] = 0
            
        if watering_model:
            try:
                # RF model expects all 9 features
                probs = watering_model.predict_proba(df_feat)[0]
                
                # Check if model has more than one class
                if len(probs) > 1:
                    # Model has both class 0 and 1
                    prob_water = float(probs[1])
                else:
                    # Safety: Model only knows ONE class (likely 0)
                    # If the only known class is 0, probability of needing water (class 1) is 0
                    prob_water = 1.0 if watering_model.classes_[0] == 1 else 0.0
                    if len(readings_history) % 10 == 0: # Log every 10 readings to avoid spam
                        log.warning(f"[ML] Model only knows one class: {watering_model.classes_}. Probability of class 1 will be constant.")

                data["watering_probability"] = round(prob_water, 4)
                log.info(f"[ML] Prediction | Prob: {prob_water} | Features: {feature_vals}")
            except Exception as e:
                log.error(f"Watering model error: {e}")
                data["watering_probability"] = 0
        else:
            data["watering_probability"] = 0

        # Update latest memory cache for frontend (without the MongoDB _id)
        latest_sensor_data = data.copy()

        # Save to MongoDB
        data_to_save = data.copy()
        result = collection.insert_one(data_to_save)
        log.info(f"[SAVE] Saved [{msg.topic}] | plant: {data.get('plant_type')} | "
                 f"soil: {data.get('soil_moisture')}% | "
                 f"temp: {data.get('temperature')}°C | "
                 f"is_anomaly: {data.get('is_anomaly')} | "
                 f"_id: {result.inserted_id}")

    except json.JSONDecodeError as e:
        log.error(f"❌ JSON parse error: {e} | raw: {msg.payload}")

    except Exception as e:
        log.error(f"[ERROR] Failed to save to MongoDB: {e}")
        # Try to reconnect MongoDB
        log.info("[RETRY] Attempting MongoDB reconnect...")
        collection = connect_mongo()

def on_log(client, userdata, level, buf):
    pass  # suppress verbose MQTT internal logs

# -------- MQTT CLIENT SETUP --------
def create_mqtt_client():
    # Use a unique client ID to prevent disconnect loops if multiple instances run
    unique_client_id = f"PlantMonitor_PC_{int(time.time())}"
    
    try:
        # For paho-mqtt v2+
        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION1, client_id=unique_client_id, clean_session=True)
    except AttributeError:
        # Fallback for older paho-mqtt versions
        client = mqtt.Client(client_id=unique_client_id, clean_session=True)
        
    client.on_connect    = on_connect
    client.on_disconnect = on_disconnect
    client.on_message    = on_message
    client.on_log        = on_log

    # Auto reconnect settings
    client.reconnect_delay_set(min_delay=1, max_delay=30)
    return client

# -------- MAIN --------
def main():
    mqtt_client = create_mqtt_client()

    # Connect to MQTT broker
    while True:
        try:
            log.info(f"Connecting to MQTT broker: {MQTT_BROKER}:{MQTT_PORT}")
            mqtt_client.connect(MQTT_BROKER, MQTT_PORT, keepalive=60)
            break
        except Exception as e:
            log.error(f"[ERROR] MQTT connect failed: {e}. Retrying in 5s...")
            time.sleep(5)

    try:
        log.info("[INFO] Starting MQTT background thread...")
        mqtt_client.loop_start()  # Non-blocking, handles reconnects automatically
        
        log.info("[INFO] Starting Flask API server on port 5000...")
        app.run(host='0.0.0.0', port=5000, debug=False, use_reloader=False)

    except KeyboardInterrupt:
        log.info("\n[STOP] Stopped by user.")
        mqtt_client.disconnect()
        mqtt_client.loop_stop()

if __name__ == "__main__":
    main()